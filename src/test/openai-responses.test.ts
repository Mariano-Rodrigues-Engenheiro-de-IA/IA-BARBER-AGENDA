import { describe, it, expect } from "vitest";
import {
  chatBodyToResponsesBody,
  responsesToChatCompletion,
  chatCompletionViaResponses,
} from "../../supabase/functions/whatsapp-webhook/openai-responses";
import { summarizeOpenAiRequest, summarizeOpenAiResponse } from "../../supabase/functions/whatsapp-webhook/trace-compact";

const reasoningItem = { type: "reasoning", summary: [], encrypted_content: "ENC123" };

const chatBody = {
  model: "gpt-6-luna",
  max_completion_tokens: 500,
  reasoning_effort: "none",
  tool_choice: "auto",
  temperature: 0.3,
  tools: [
    { type: "function", function: { name: "listar_horarios", description: "x", parameters: { type: "object", properties: { data: { type: "string" } } } } },
  ],
  messages: [
    { role: "system", content: "Você é a assistente." },
    { role: "user", content: [{ type: "text", text: "olha a foto" }, { type: "image_url", image_url: { url: "data:image/png;base64,AAA" } }] },
    {
      role: "assistant",
      content: null,
      tool_calls: [{ id: "call_1", type: "function", function: { name: "listar_horarios", arguments: "{\"data\":\"2026-12-15\"}" } }],
      _reasoning_items: [reasoningItem],
    },
    { role: "tool", tool_call_id: "call_1", content: "{\"horarios\":[\"10:00\"]}" },
  ],
};

describe("chatBodyToResponsesBody", () => {
  it("traduz mensagens, tools e aplica o esforço configurado", () => {
    const b = chatBodyToResponsesBody(chatBody, { reasoningEffort: "low" });
    expect(b.model).toBe("gpt-6-luna");
    expect(b.reasoning).toEqual({ effort: "low" });
    expect(b.store).toBe(false);
    expect(b.include).toEqual(["reasoning.encrypted_content"]);
    expect(b.max_output_tokens).toBe(2000); // folga mínima com raciocínio ligado
    expect(b.temperature).toBeUndefined(); // não aceito com raciocínio
    expect(b.tools[0]).toMatchObject({ type: "function", name: "listar_horarios", strict: false });
    expect(b.tool_choice).toBe("auto");
    expect(b.input).toEqual([
      { role: "system", content: "Você é a assistente." },
      { role: "user", content: [{ type: "input_text", text: "olha a foto" }, { type: "input_image", image_url: "data:image/png;base64,AAA" }] },
      reasoningItem,
      { type: "function_call", call_id: "call_1", name: "listar_horarios", arguments: "{\"data\":\"2026-12-15\"}" },
      { type: "function_call_output", call_id: "call_1", output: "{\"horarios\":[\"10:00\"]}" },
    ]);
  });

  it("sem raciocínio mantém limite e temperatura; tool_choice forçado é convertido", () => {
    const b = chatBodyToResponsesBody(
      { ...chatBody, tool_choice: { type: "function", function: { name: "listar_horarios" } }, response_format: { type: "json_object" } },
      { reasoningEffort: "none" },
    );
    expect(b.max_output_tokens).toBe(500);
    expect(b.temperature).toBe(0.3);
    expect(b.include).toBeUndefined();
    expect(b.tool_choice).toEqual({ type: "function", name: "listar_horarios" });
    expect(b.text).toEqual({ format: { type: "json_object" } });
  });

  it("includeReasoning=false omite os itens de raciocínio", () => {
    const b = chatBodyToResponsesBody(chatBody, { reasoningEffort: "low", includeReasoning: false });
    expect(b.input.some((i: any) => i.type === "reasoning")).toBe(false);
  });
});

describe("responsesToChatCompletion", () => {
  it("function_call vira tool_calls com raciocínio anexado", () => {
    const c = responsesToChatCompletion({
      id: "resp_1",
      model: "gpt-6-luna",
      status: "completed",
      output: [
        { type: "reasoning", id: "rs_1", summary: [], encrypted_content: "ENC" },
        { type: "function_call", id: "fc_1", call_id: "call_9", name: "criar_agendamento", arguments: "{\"a\":1}" },
      ],
      usage: { input_tokens: 100, output_tokens: 50, total_tokens: 150, input_tokens_details: { cached_tokens: 80 }, output_tokens_details: { reasoning_tokens: 30 } },
    });
    expect(c.choices[0].finish_reason).toBe("tool_calls");
    expect(c.choices[0].message.tool_calls).toEqual([
      { id: "call_9", type: "function", function: { name: "criar_agendamento", arguments: "{\"a\":1}" } },
    ]);
    expect(c.choices[0].message._reasoning_items).toEqual([{ type: "reasoning", summary: [], encrypted_content: "ENC" }]);
    expect(c.usage).toMatchObject({ prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 });
    expect(c.usage.prompt_tokens_details.cached_tokens).toBe(80);
    expect(c.usage.completion_tokens_details.reasoning_tokens).toBe(30);
  });

  it("texto vira content; incompleto vira length", () => {
    const ok = responsesToChatCompletion({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: "Oi!" }] }] });
    expect(ok.choices[0].message).toEqual({ role: "assistant", content: "Oi!" });
    expect(ok.choices[0].finish_reason).toBe("stop");
    const cut = responsesToChatCompletion({ status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, output: [] });
    expect(cut.choices[0].finish_reason).toBe("length");
    expect(cut.choices[0].message.content).toBeNull();
  });
});

describe("chatCompletionViaResponses", () => {
  it("refaz sem itens de raciocínio quando a API recusa", async () => {
    const sent: any[] = [];
    const fake = async (_url: any, init: any) => {
      sent.push(JSON.parse(init.body));
      if (sent.length === 1) return new Response("{\"error\":{\"message\":\"Invalid reasoning item\"}}", { status: 400 });
      return new Response(JSON.stringify({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: "ok" }] }] }), { status: 200 });
    };
    const r = await chatCompletionViaResponses("k", JSON.stringify(chatBody), { reasoningEffort: "low", fetchImpl: fake as any });
    expect(r.status).toBe(200);
    expect((await r.json()).choices[0].message.content).toBe("ok");
    expect(sent.length).toBe(2);
    expect(sent[0].input.some((i: any) => i.type === "reasoning")).toBe(true);
    expect(sent[1].input.some((i: any) => i.type === "reasoning")).toBe(false);
  });

  it("repassa erro transitório com o mesmo status (o retry do chamador decide)", async () => {
    const fake = async () => new Response("rate", { status: 429 });
    const r = await chatCompletionViaResponses("k", JSON.stringify(chatBody), { reasoningEffort: "low", fetchImpl: fake as any });
    expect(r.status).toBe(429);
    expect(await r.text()).toBe("rate");
  });

  it("400 sem relação com raciocínio volta direto, sem nova chamada", async () => {
    let calls = 0;
    const fake = async () => { calls++; return new Response("{\"error\":\"bad model\"}", { status: 400 }); };
    const r = await chatCompletionViaResponses("k", JSON.stringify(chatBody), { reasoningEffort: "low", fetchImpl: fake as any });
    expect(r.status).toBe(400);
    expect(calls).toBe(1);
  });
});

describe("trace-compact com Responses API", () => {
  it("resume requisição e resposta no formato Responses", () => {
    const req = summarizeOpenAiRequest(JSON.stringify(chatBodyToResponsesBody(chatBody, { reasoningEffort: "low" })));
    expect(req).toMatchObject({ model: "gpt-6-luna", tools: 1, reasoning_effort: "low", max_completion_tokens: 2000 });
    expect(req.messages).toBe(5);
    const res = summarizeOpenAiResponse(JSON.stringify({
      model: "gpt-6-luna",
      status: "completed",
      output: [{ type: "function_call", call_id: "c", name: "agendar", arguments: "{}" }],
      usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15, output_tokens_details: { reasoning_tokens: 3 } },
    }));
    expect(res).toMatchObject({ finish_reason: "tool_calls", tool_calls: ["agendar"] });
    expect(res.usage).toMatchObject({ prompt_tokens: 10, completion_tokens: 5, reasoning_tokens: 3, total_tokens: 15 });
  });
});
