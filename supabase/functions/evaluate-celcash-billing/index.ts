// 2 modos de chamada:
//  - Cron (sem tenant_id no body): chamado por pg_cron 1x/dia, processa
//    TODOS os tenants com celcash_billing_config.active=true OU
//    due_today_active=true. Autenticação: header `apikey` =
//    SUPABASE_PUBLISHABLE_KEY (padrão pg_cron).
//  - Sob demanda (body { tenant_id: "uuid" }): botão "Cobrar agora" no
//    painel do cliente. Autenticação: JWT do próprio usuário logado
//    (Authorization: Bearer), verificado como pertencente a esse tenant
//    (ou admin). Roda a MESMA lógica de decisão do cron — o botão não
//    ignora a configuração, só executa na hora em vez de esperar o cron
//    do dia seguinte.
//
// ⚠️ Adicionado (17/09): 2 disparos distintos, cada um com seu próprio
// liga/desliga e mensagem:
//   1. "Vence hoje" (due_today) — lembrete pra quem vence EXATAMENTE
//      hoje, mensagem mais leve. Manda no máximo 1x por vencimento (não
//      repete, cada mês tem uma data nova).
//   2. "Atrasados" (overdue) — a cobrança já existente, agora excluindo
//      quem vence hoje (esses só recebem o lembrete acima, não os dois)
//      e com um teto configurável de dias em atraso (overdue_max_days —
//      null = sem teto).
//
// ⚠️ Decisão explícita do usuário: cobrança automática NÃO respeita a
// etiqueta "IA OFF" nem "conversa pausada" (atendimento humano em
// andamento) — diferente do follow-up comum, cobrança sempre sai. Só a
// proteção anti-loop (nunca mandar pro número de outra instância da
// própria plataforma) continua valendo.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { dueTodayAmountCents } from "./due-today-amount.ts";

const corsHeaders = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };

/** Compara dois telefones brasileiros tolerando o "9" extra do celular. */
function tolerantPhoneMatch(a: string, b: string): boolean {
  const da = String(a ?? "").replace(/\D/g, "");
  const db = String(b ?? "").replace(/\D/g, "");
  if (!da || !db) return false;
  if (da === db) return true;
  const strip9 = (v: string) => (v.length === 13 && v.startsWith("55") ? v.slice(0, 4) + v.slice(5) : v);
  return strip9(da) === strip9(db);
}

function formatCentsBRL(cents: number | null | undefined): string {
  if (!cents) return "";
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function formatDateBR(dateStr: string | null | undefined): string {
  if (!dateStr) return "";
  const d = new Date(dateStr + "T00:00:00");
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("pt-BR");
}

function renderMessage(template: string, sub: { name: string | null; next_due_date?: string | null; overdue_amount_cents?: number | null }, daysOverdue?: number | null): string {
  const safeName = (sub.name || "").trim().split(/\s+/)[0] || "";
  const vencimento = formatDateBR(sub.next_due_date);
  const valor = formatCentsBRL(sub.overdue_amount_cents);
  const diasAtraso = daysOverdue != null ? String(daysOverdue) : "";
  return template
    .replace(/\{\{nome\}\}/gi, safeName || "tudo bem?")
    .replace(/\{nome\}/gi, safeName || "tudo bem?")
    .replace(/\{\{vencimento\}\}/gi, vencimento)
    .replace(/\{vencimento\}/gi, vencimento)
    .replace(/\{\{valor\}\}/gi, valor)
    .replace(/\{valor\}/gi, valor)
    .replace(/\{\{dias_atraso\}\}/gi, diasAtraso)
    .replace(/\{dias_atraso\}/gi, diasAtraso);
}

/** Divide uma mensagem renderizada em vários blocos — cada um vira uma
 * mensagem de WhatsApp separada. Marcador: uma linha só com "---" (o
 * usuário digita isso no textarea do template, onde quer quebrar).
 * ⚠️ Adicionado (19/09), pedido do usuário: mensagem de "sem cartão"
 * enviada em 2 blocos separados, em vez de 1 mensagem só. Genérico —
 * funciona em qualquer template, não só o de sem cartão. */
function splitIntoBlocks(text: string): string[] {
  return text
    .split(/\n\s*---\s*\n/)
    .map((b) => b.trim())
    .filter(Boolean);
}

function daysSince(dateStr: string | null): number | null {
  if (!dateStr) return null;
  const d = new Date(dateStr + (dateStr.length === 10 ? "T00:00:00" : ""));
  if (Number.isNaN(d.getTime())) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  d.setHours(0, 0, 0, 0);
  return Math.round((today.getTime() - d.getTime()) / 86400000);
}

function todayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

// ⚠️ Reescrito (18/09): antes mandava tudo direto, em sequência, sem
// pausa — usuário pediu intervalo de 1-2 min entre cada mensagem (risco
// de bloqueio no WhatsApp por volume). Uma função Edge rodando dentro do
// limite de tempo de uma requisição não aguenta esperar 1-2 min entre
// dezenas de mensagens (30 pessoas x ~1.5min = ~45min, bem além do
// limite). Por isso, agora só ENFILEIRA (celcash_billing_queue) com um
// horário agendado — quem manda de verdade é a Edge Function separada
// process-celcash-billing-queue, rodando a cada 1 minuto via cron.
async function enqueueOne(
  supabase: any,
  tenant: any,
  sub: any,
  message: string,
  messageType: "due_today" | "overdue" | "owner_alert",
  scheduledAt: Date,
  // Aviso ao dono vai para um número diferente do cliente inadimplente
  // (sub.phone_e164) — quando informado, usa este telefone como destino,
  // mantendo sub.celcash_customer_id só para controle de dedup/log (saber
  // sobre qual cliente inadimplente o aviso trata).
  destinationOverride?: { phone_e164: string; name?: string },
  // true = esse bloco é uma CONTINUAÇÃO do bloco anterior (mesma
  // "cobrança lógica", mensagem dividida em vários WhatsApp separados)
  // — não conta como uma cobrança nova pro limite máximo nem pra
  // checagem de "já mandei hoje".
  isContinuation = false,
): Promise<void> {
  await supabase.from("celcash_billing_queue").insert({
    tenant_id: tenant.id,
    celcash_customer_id: sub.celcash_customer_id,
    phone_e164: destinationOverride?.phone_e164 ?? sub.phone_e164,
    name: destinationOverride?.name ?? sub.name,
    message_type: messageType,
    message_text: message,
    overdue_amount_cents_at_send: sub.overdue_amount_cents,
    next_due_date_at_send: sub.next_due_date,
    scheduled_at: scheduledAt.toISOString(),
    is_continuation: isContinuation,
  });
}

/** Enfileira uma mensagem, dividindo em vários blocos quando o template
 * tiver o marcador "---" — cada bloco vira 1 mensagem de WhatsApp,
 * mandada poucos segundos depois da anterior (mesma pessoa, sem
 * precisar do intervalo grande usado entre pessoas diferentes). Só o
 * primeiro bloco conta pra dedup/limite (ver isContinuation). */
async function enqueueMessage(
  supabase: any,
  tenant: any,
  sub: any,
  message: string,
  messageType: "due_today" | "overdue" | "owner_alert",
  firstScheduledAt: Date,
  destinationOverride?: { phone_e164: string; name?: string },
): Promise<void> {
  const blocks = splitIntoBlocks(message);
  let scheduledAt = firstScheduledAt;
  for (let i = 0; i < blocks.length; i++) {
    await enqueueOne(supabase, tenant, sub, blocks[i], messageType, scheduledAt, destinationOverride, i > 0);
    scheduledAt = new Date(scheduledAt.getTime() + (2500 + Math.random() * 1500)); // 2.5-4s entre blocos
  }
}

async function processTenant(
  supabase: any,
  config: any,
  instanceNumbers: Array<{ name: string; number: string }>,
): Promise<{ queued: number; skipped: number; errors: number }> {
  let queued = 0, skipped = 0, errors = 0;
  const tenant = config.tenants;
  if (!tenant || tenant.status !== "active") return { queued, skipped, errors };

  const uazapiUrl = tenant.uazapi_url || Deno.env.get("UAZAPI_URL");
  const uazapiToken = tenant.uazapi_token || Deno.env.get("UAZAPI_TOKEN");
  if (!uazapiUrl || !uazapiToken) return { queued, skipped, errors: errors + 1 };

  const { data: overdueList, error: odErr } = await supabase
    .from("celcash_overdue_subscribers")
    .select("*")
    .eq("tenant_id", tenant.id)
    .not("phone_e164", "is", null)
    .limit(500);
  if (odErr || !overdueList?.length) return { queued, skipped, errors };

  const customerIds = overdueList.map((o: any) => o.celcash_customer_id);
  const { data: sentLogRows } = await supabase
    .from("celcash_billing_sent_log")
    .select("celcash_customer_id, sent_at, message_type, next_due_date_at_send, is_continuation")
    .eq("tenant_id", tenant.id)
    .in("celcash_customer_id", customerIds)
    .order("sent_at", { ascending: false });

  // Já enfileirado (pendente ou já enviado) nesta rodada — evita duplicar
  // se o cron rodar de novo antes da fila anterior esvaziar.
  const { data: queuedRows } = await supabase
    .from("celcash_billing_queue")
    .select("celcash_customer_id, message_type, next_due_date_at_send, is_continuation")
    .eq("tenant_id", tenant.id)
    .in("celcash_customer_id", customerIds)
    .in("status", ["pending", "sent"]);
  const alreadyQueued = new Set<string>(
    (queuedRows ?? [])
      .filter((r: any) => !r.is_continuation)
      .map((r: any) => `${r.celcash_customer_id}::${r.message_type}::${r.next_due_date_at_send}`)
  );

  // Último envio de "atrasado" por cliente — guarda também o vencimento
  // que foi cobrado, pra diferenciar "já cobrei essa MESMA dívida" (aplica
  // days_after_due/repeat_every_days) de "isso é uma dívida NOVA, com
  // vencimento diferente da última vez" (trata como primeira cobrança
  // desse período, não bloqueia por 'já mandei uma vez pra esse cliente').
  // ⚠️ Corrigido (18/09, caso real de teste do usuário): antes só guardava
  // sent_at, sem o vencimento — um cliente que já tinha recebido cobrança
  // de uma dívida ANTIGA nunca mais receberia nada, mesmo caindo em atraso
  // de novo depois (dívida nova), se repeat_every_days estivesse vazio.
  const lastOverdueSentByCustomer = new Map<string, { sentAt: string; dueDate: string | null }>();
  // Já mandou o lembrete de "vence hoje" pra ESSE vencimento específico?
  const dueTodayAlreadySent = new Set<string>();
  // Já avisou o dono sobre ESSA dívida específica (customer + vencimento)?
  const ownerAlertAlreadySent = new Set<string>();
  // Quantas cobranças de "atrasado" já foram mandadas pra CADA dívida
  // específica (customer + vencimento) — usado pro limite máximo de
  // cobranças por dívida (pedido do usuário, 19/09: no máximo 5).
  const overdueSentCountByDebt = new Map<string, number>();
  for (const row of sentLogRows ?? []) {
    if (row.is_continuation) continue; // conta como parte da mensagem anterior, não uma cobrança nova
    if (row.message_type === "overdue") {
      if (!lastOverdueSentByCustomer.has(row.celcash_customer_id)) {
        lastOverdueSentByCustomer.set(row.celcash_customer_id, { sentAt: row.sent_at, dueDate: row.next_due_date_at_send });
      }
      const debtKey = `${row.celcash_customer_id}::${row.next_due_date_at_send}`;
      overdueSentCountByDebt.set(debtKey, (overdueSentCountByDebt.get(debtKey) ?? 0) + 1);
    } else if (row.message_type === "due_today") {
      dueTodayAlreadySent.add(`${row.celcash_customer_id}::${row.next_due_date_at_send}`);
    } else if (row.message_type === "owner_alert") {
      ownerAlertAlreadySent.add(`${row.celcash_customer_id}::${row.next_due_date_at_send}`);
    }
  }

  const today = todayStr();
  const dueToday = overdueList.filter((o: any) => o.next_due_date === today);
  const pastDue = overdueList.filter((o: any) => o.next_due_date !== today);

  // Intervalo entre cada mensagem enfileirada, configurável no painel
  // (pace_seconds_min/max) — padrão 60-120s, variando a cada uma (não
  // fixo), pra não mandar tudo em rajada e reduzir risco de bloqueio no
  // WhatsApp.
  const paceMin = config.pace_seconds_min ?? 60;
  const paceMax = Math.max(config.pace_seconds_max ?? 120, paceMin);
  let cursor = Date.now();
  const nextScheduledAt = (): Date => {
    const jitterMs = (paceMin + Math.random() * (paceMax - paceMin)) * 1000;
    cursor += jitterMs;
    return new Date(cursor);
  };

  // ===== Grupo 1: vence hoje =====
  if (config.due_today_active) {
    for (const sub of dueToday) {
      const key = `${sub.celcash_customer_id}::${sub.next_due_date}`;
      if (dueTodayAlreadySent.has(key)) { skipped++; continue; }
      if (alreadyQueued.has(`${sub.celcash_customer_id}::due_today::${sub.next_due_date}`)) { skipped++; continue; }

      const selfInstance = instanceNumbers.find((t) => tolerantPhoneMatch(sub.phone_e164, t.number));
      if (selfInstance) { skipped++; continue; }

      // Cliente sem cartão cadastrado recebe uma mensagem própria, igual
      // já acontece na cobrança de atraso — pedido do usuário, 19/09.
      const template = sub.no_card_on_file
        ? config.due_today_no_card_message_template
        : config.due_today_message_template;
      // Valor só da cobrança que vence hoje (não a soma do que está em
      // aberto) — ver due-today-amount.ts. Vai também para o registro da
      // fila/log, para o valor registrado bater com o valor enviado.
      const dueTodaySub = { ...sub, overdue_amount_cents: dueTodayAmountCents(sub) };
      const message = renderMessage(template, dueTodaySub);
      await enqueueMessage(supabase, tenant, dueTodaySub, message, "due_today", nextScheduledAt());
      queued++;
    }
  }

  // ===== Grupo 2: atrasados (exclui quem vence hoje, respeita teto de dias) =====
  if (config.active) {
    for (const sub of pastDue) {
      const daysOverdue = daysSince(sub.next_due_date);
      if (daysOverdue === null || daysOverdue < config.days_after_due) { skipped++; continue; }
      if (config.overdue_max_days != null && daysOverdue > config.overdue_max_days) { skipped++; continue; }

      const lastSent = lastOverdueSentByCustomer.get(sub.celcash_customer_id);
      // Só bloqueia/aplica repetição se for a MESMA dívida (mesmo
      // vencimento) já cobrada antes. Vencimento diferente = dívida nova,
      // trata como primeira cobrança desse período — não fica preso pra
      // sempre por causa de uma cobrança antiga já resolvida.
      if (lastSent && lastSent.dueDate === sub.next_due_date) {
        if (config.repeat_every_days == null) { skipped++; continue; }
        const daysSinceLastSent = daysSince(lastSent.sentAt.slice(0, 10));
        if (daysSinceLastSent === null || daysSinceLastSent < config.repeat_every_days) { skipped++; continue; }
      }
      // Limite máximo de cobranças por dívida (padrão: 5) — depois disso,
      // para de insistir automaticamente nessa mesma dívida específica.
      const debtKey = `${sub.celcash_customer_id}::${sub.next_due_date}`;
      const sentCount = overdueSentCountByDebt.get(debtKey) ?? 0;
      if (sentCount >= config.max_overdue_messages) { skipped++; continue; }
      if (alreadyQueued.has(`${sub.celcash_customer_id}::overdue::${sub.next_due_date}`)) { skipped++; continue; }

      const selfInstance = instanceNumbers.find((t) => tolerantPhoneMatch(sub.phone_e164, t.number));
      if (selfInstance) {
        console.log(`[CelCashBilling] Pulado ${sub.phone_e164}: é o número da instância "${selfInstance.name}".`);
        skipped++;
        continue;
      }

      // Cliente sem cartão cadastrado recebe uma mensagem própria, que
      // pede pra atualizar o cartão em vez de "regularizar" genericamente
      // — pedido do usuário, 19/09.
      const template = sub.no_card_on_file ? config.no_card_message_template : config.message_template;
      const message = renderMessage(template, sub);
      await enqueueMessage(supabase, tenant, sub, message, "overdue", nextScheduledAt());
      queued++;
    }
  }

  // ===== Grupo 3: aviso ao dono (cliente bateu o limite de dias em atraso) =====
  if (config.owner_alert_active && config.owner_alert_phone_e164) {
    for (const sub of pastDue) {
      const daysOverdue = daysSince(sub.next_due_date);
      if (daysOverdue === null || daysOverdue < config.owner_alert_days) { skipped++; continue; }

      const key = `${sub.celcash_customer_id}::${sub.next_due_date}`;
      if (ownerAlertAlreadySent.has(key)) { skipped++; continue; }
      if (alreadyQueued.has(`${sub.celcash_customer_id}::owner_alert::${sub.next_due_date}`)) { skipped++; continue; }

      const message = renderMessage(config.owner_alert_message_template, sub, daysOverdue);
      await enqueueMessage(supabase, tenant, sub, message, "owner_alert", nextScheduledAt(), {
        phone_e164: config.owner_alert_phone_e164,
      });
      queued++;
    }
  }

  return { queued, skipped, errors };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const body = await req.json().catch(() => ({}));
  const requestedTenantId = typeof body.tenant_id === "string" ? body.tenant_id : null;

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
  );

  if (requestedTenantId) {
    // ===== Modo sob demanda: botão "Cobrar agora" =====
    const authHeader = req.headers.get("Authorization") || "";
    const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!bearer) {
      return new Response(JSON.stringify({ ok: false, error: "unauthorized" }), {
        status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const anonClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } }
    );
    const { data: { user } } = await anonClient.auth.getUser();
    if (!user) {
      return new Response(JSON.stringify({ ok: false, error: "unauthorized" }), {
        status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const { data: isAdmin } = await supabase.rpc("has_role", { _user_id: user.id, _role: "admin" });
    let allowed = !!isAdmin;
    if (!allowed) {
      const { data: membership } = await supabase
        .from("tenant_users")
        .select("tenant_id")
        .eq("user_id", user.id)
        .eq("tenant_id", requestedTenantId)
        .maybeSingle();
      allowed = !!membership;
    }
    if (!allowed) {
      return new Response(JSON.stringify({ ok: false, error: "forbidden" }), {
        status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: config, error: cfgErr } = await supabase
      .from("celcash_billing_config")
      .select("*, tenants(*)")
      .eq("tenant_id", requestedTenantId)
      .or("active.eq.true,due_today_active.eq.true,owner_alert_active.eq.true")
      .maybeSingle();
    if (cfgErr) {
      return new Response(JSON.stringify({ ok: false, error: cfgErr.message }), {
        status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    if (!config) {
      return new Response(JSON.stringify({ ok: true, queued: 0, skipped: 0, errors: 0, note: "config_inactive_or_missing" }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: allTenantsRaw } = await supabase.from("tenants").select("id, name, whatsapp_number");
    const instanceNumbers = (allTenantsRaw ?? [])
      .filter((t: any) => t.whatsapp_number)
      .map((t: any) => ({ name: t.name, number: String(t.whatsapp_number) }));

    const result = await processTenant(supabase, config, instanceNumbers);
    return new Response(JSON.stringify({ ok: true, ...result }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  // ===== Modo cron: todos os tenants =====
  const apikey = req.headers.get("apikey") ?? "";
  const expectedKeys = [
    Deno.env.get("SUPABASE_PUBLISHABLE_KEY"),
    Deno.env.get("SUPABASE_ANON_KEY"),
  ].filter((k): k is string => !!k);
  let cronAuthorized = !!apikey && expectedKeys.includes(apikey);
  // Token interno do agendador (mesmo padrão do audit-monitor: guardado no banco)
  const providedSecret = req.headers.get("x-cron-secret");
  if (!cronAuthorized && providedSecret) {
    const cronSecret = Deno.env.get("CRON_SECRET");
    if (cronSecret && providedSecret === cronSecret) {
      cronAuthorized = true;
    } else {
      const { data: internalToken } = await supabase.rpc("get_internal_cron_token");
      cronAuthorized = typeof internalToken === "string" && providedSecret === internalToken;
    }
  }
  if (!cronAuthorized) {
    return new Response(JSON.stringify({ ok: false, error: "unauthorized" }), {
      status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  let queued = 0, skipped = 0, errors = 0;

  try {
    const { data: configs, error: cfgErr } = await supabase
      .from("celcash_billing_config")
      .select("*, tenants(*)")
      .or("active.eq.true,due_today_active.eq.true,owner_alert_active.eq.true");

    if (cfgErr) {
      return new Response(JSON.stringify({ ok: false, error: cfgErr.message }), {
        status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (!configs?.length) {
      return new Response(JSON.stringify({ ok: true, queued: 0, skipped: 0, errors: 0, note: "no_active_configs" }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: allTenantsRaw } = await supabase.from("tenants").select("id, name, whatsapp_number");
    const instanceNumbers = (allTenantsRaw ?? [])
      .filter((t: any) => t.whatsapp_number)
      .map((t: any) => ({ name: t.name, number: String(t.whatsapp_number) }));

    for (const config of configs) {
      const r = await processTenant(supabase, config, instanceNumbers);
      queued += r.queued;
      skipped += r.skipped;
      errors += r.errors;
    }

    return new Response(JSON.stringify({ ok: true, queued, skipped, errors }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e: any) {
    console.error("[CelCashBilling] erro geral:", e);
    return new Response(JSON.stringify({ ok: false, error: e.message || String(e) }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
