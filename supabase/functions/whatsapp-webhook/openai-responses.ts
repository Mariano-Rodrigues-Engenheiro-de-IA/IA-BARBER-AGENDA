// Adaptador Chat Completions -> Responses API (OpenAI).
//
// Por quê: a partir do GPT-5.4, /v1/chat/completions só aceita function tools com
// reasoning_effort "none". Pra usar raciocínio (ex.: gpt-6-luna com "low") junto
// com ferramentas é obrigatório o /v1/responses. Em vez de reescrever as ~15
// chamadas do webhook, este módulo recebe o MESMO body de Chat Completions,
// traduz pra Responses, e devolve um Response com JSON no formato de Chat
// Completions (choices[0].message, finish_reason, usage). O resto do código não
// muda.
//
// Raciocínio entre rodadas: os itens "reasoning" (criptografados, store:false)
// voltam anexados na mensagem do assistente em `_reasoning_items` e são
// reenviados antes das function_call correspondentes na rodada seguinte. Se a
// API recusar esses itens (400), a chamada é refeita uma vez sem eles.

export type ChatViaResponsesOptions = {
  /** Esforço de raciocínio usado em TODAS as chamadas (ignora o reasoning_effort do body). */
  reasoningEffort?: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
};

const RESPONSES_URL = "https://api.openai.com/v1/responses";
// Raciocínio conta dentro de max_output_tokens: limites pequenos (500) zeravam o
// texto no gpt-5-mini (finish "length"). Com raciocínio ligado garantimos folga.
const MIN_OUTPUT_TOKENS_WITH_REASONING = 2000;

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((p: any) => (typeof p === "string" ? p : p?.text ?? ""))
      .filter(Boolean)
      .join("\n");
  }
  if (content == null) return "";
  return typeof content === "object" ? JSON.stringify(content) : String(content);
}

function convertUserContent(content: unknown): unknown {
  if (!Array.isArray(content)) return textOf(content);
  return content.map((p: any) => {
    if (p?.type === "image_url") {
      const url = typeof p.image_url === "string" ? p.image_url : p.image_url?.url;
      return { type: "input_image", image_url: url };
    }
    if (p?.type === "text" || p?.type === "input_text") return { type: "input_text", text: String(p.text ?? "") };
    return { type: "input_text", text: textOf([p]) };
  });
}

export function chatMessagesToResponsesInput(messages: any[], includeReasoning = true): any[] {
  const input: any[] = [];
  for (const m of messages || []) {
    if (!m || typeof m !== "object") continue;
    const role = m.role;
    if (role === "system" || role === "developer") {
      input.push({ role, content: textOf(m.content) });
    } else if (role === "user") {
      input.push({ role: "user", content: convertUserContent(m.content) });
    } else if (role === "assistant") {
      const toolCalls = Array.isArray(m.tool_calls) ? m.tool_calls : [];
      if (includeReasoning && toolCalls.length && Array.isArray(m._reasoning_items)) {
        for (const r of m._reasoning_items) input.push(r);
      }
      const txt = textOf(m.content);
      if (txt.trim()) input.push({ role: "assistant", content: txt });
      for (const tc of toolCalls) {
        input.push({
          type: "function_call",
          call_id: String(tc.id),
          name: String(tc.function?.name ?? ""),
          arguments: typeof tc.function?.arguments === "string" ? tc.function.arguments : JSON.stringify(tc.function?.arguments ?? {}),
        });
      }
    } else if (role === "tool") {
      input.push({ type: "function_call_output", call_id: String(m.tool_call_id), output: textOf(m.content) });
    }
  }
  return input;
}

function convertTools(tools: any[]): any[] {
  return (tools || []).map((t: any) => {
    if (t?.type !== "function" || !t.function) return t;
    return {
      type: "function",
      name: t.function.name,
      description: t.function.description,
      parameters: t.function.parameters ?? { type: "object", properties: {} },
      // No Responses o padrão de strict é true (exige schema estrito). Mantém o
      // comportamento do Chat Completions: só é estrito se o tool pedir.
      strict: t.function.strict === true,
    };
  });
}

function convertToolChoice(tc: any): any {
  if (tc == null || typeof tc === "string") return tc;
  if (tc.type === "function" && tc.function?.name) return { type: "function", name: tc.function.name };
  return tc;
}

export function chatBodyToResponsesBody(chat: any, opts: { reasoningEffort?: string; includeReasoning?: boolean } = {}): any {
  const effort = (opts.reasoningEffort || chat.reasoning_effort || "none").trim();
  const reasoningOn = effort !== "none";
  const body: any = {
    model: chat.model,
    input: chatMessagesToResponsesInput(chat.messages, opts.includeReasoning !== false),
    store: false,
    reasoning: { effort },
  };
  if (reasoningOn) body.include = ["reasoning.encrypted_content"];
  const maxTok = chat.max_completion_tokens ?? chat.max_tokens;
  if (typeof maxTok === "number") {
    body.max_output_tokens = reasoningOn ? Math.max(maxTok, MIN_OUTPUT_TOKENS_WITH_REASONING) : Math.max(maxTok, 16);
  }
  if (Array.isArray(chat.tools) && chat.tools.length) {
    body.tools = convertTools(chat.tools);
    if (chat.tool_choice !== undefined) body.tool_choice = convertToolChoice(chat.tool_choice);
    if (chat.parallel_tool_calls !== undefined) body.parallel_tool_calls = chat.parallel_tool_calls;
  }
  const rf = chat.response_format;
  if (rf?.type === "json_object") body.text = { format: { type: "json_object" } };
  else if (rf?.type === "json_schema" && rf.json_schema) {
    body.text = { format: { type: "json_schema", name: rf.json_schema.name || "out", schema: rf.json_schema.schema, strict: rf.json_schema.strict === true } };
  }
  // temperature/top_p não são aceitos por modelos de raciocínio com esforço > none.
  if (!reasoningOn) {
    if (typeof chat.temperature === "number") body.temperature = chat.temperature;
    if (typeof chat.top_p === "number") body.top_p = chat.top_p;
  }
  return body;
}

export function responsesToChatCompletion(r: any): any {
  const out: any[] = Array.isArray(r?.output) ? r.output : [];
  const reasoningItems: any[] = [];
  const toolCalls: any[] = [];
  const texts: string[] = [];
  for (const item of out) {
    if (item?.type === "reasoning") {
      // Reenviado só com encrypted_content (sem id — store:false não guarda nada).
      if (item.encrypted_content) {
        reasoningItems.push({ type: "reasoning", summary: item.summary ?? [], encrypted_content: item.encrypted_content });
      }
    } else if (item?.type === "function_call") {
      toolCalls.push({
        id: item.call_id,
        type: "function",
        function: { name: item.name, arguments: typeof item.arguments === "string" ? item.arguments : JSON.stringify(item.arguments ?? {}) },
      });
    } else if (item?.type === "message") {
      for (const c of item.content || []) {
        if (c?.type === "output_text" && typeof c.text === "string") texts.push(c.text);
        else if (c?.type === "refusal" && typeof c.refusal === "string") texts.push(c.refusal);
      }
    }
  }
  const content = texts.join("");
  const message: any = { role: "assistant", content: content || null };
  if (toolCalls.length) {
    message.tool_calls = toolCalls;
    if (reasoningItems.length) message._reasoning_items = reasoningItems;
  }
  const incomplete = r?.status === "incomplete";
  const finish_reason = toolCalls.length
    ? "tool_calls"
    : incomplete
      ? (r?.incomplete_details?.reason === "content_filter" ? "content_filter" : "length")
      : "stop";
  const u = r?.usage || {};
  return {
    id: r?.id,
    object: "chat.completion",
    model: r?.model,
    choices: [{ index: 0, message, finish_reason }],
    usage: {
      prompt_tokens: u.input_tokens ?? 0,
      completion_tokens: u.output_tokens ?? 0,
      total_tokens: u.total_tokens ?? ((u.input_tokens ?? 0) + (u.output_tokens ?? 0)),
      prompt_tokens_details: { cached_tokens: u.input_tokens_details?.cached_tokens ?? 0 },
      completion_tokens_details: { reasoning_tokens: u.output_tokens_details?.reasoning_tokens ?? 0 },
    },
  };
}

/**
 * Recebe o body (string JSON) de Chat Completions e devolve um Response cujo JSON
 * está no formato de Chat Completions. Erros HTTP da OpenAI passam adiante com o
 * mesmo status e texto (o retry/fallback do chamador continua funcionando).
 */
export async function chatCompletionViaResponses(apiKey: string, chatBody: string, opts: ChatViaResponsesOptions = {}): Promise<Response> {
  const f = opts.fetchImpl ?? fetch;
  const chat = JSON.parse(chatBody);
  const send = (includeReasoning: boolean) =>
    f(RESPONSES_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(chatBodyToResponsesBody(chat, { reasoningEffort: opts.reasoningEffort, includeReasoning })),
      signal: opts.signal,
    });

  let resp = await send(true);
  if (resp.status === 400) {
    const errText = await resp.text();
    const hasReasoningItems = (chat.messages || []).some((m: any) => Array.isArray(m?._reasoning_items) && m._reasoning_items.length);
    if (hasReasoningItems && /reasoning|encrypted/i.test(errText)) {
      console.warn(`[Responses] 400 com itens de raciocínio reenviados, refazendo sem eles: ${errText.slice(0, 200)}`);
      resp = await send(false);
    } else {
      return new Response(errText, { status: 400, headers: { "Content-Type": "application/json" } });
    }
  }
  if (!resp.ok) return resp;
  const json = await resp.json();
  return new Response(JSON.stringify(responsesToChatCompletion(json)), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}
