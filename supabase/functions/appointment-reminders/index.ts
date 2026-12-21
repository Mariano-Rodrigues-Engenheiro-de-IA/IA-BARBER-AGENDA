// Lembrete de agendamento — roda a cada 1 minuto via pg_cron
// (job appointment-reminders-every-minute). Duas etapas por rodada:
//
//  1) AVALIAR (no máximo a cada EVAL_INTERVAL_MIN por tenant, só dentro da
//     janela de envio): busca na API v2 da Bemp os agendamentos que começam
//     entre agora e agora + hours_before (+ folga) e enfileira em
//     appointment_reminders os que já chegaram na hora do lembrete. A UNIQUE
//     (tenant, agendamento, tipo, horário) impede lembrete duplicado.
//  2) ENVIAR: manda os lembretes pendentes já vencidos, espaçados, pelo
//     WhatsApp (UAZAPI) do próprio tenant, e grava no histórico da conversa
//     (chat_messages) para a IA ter o contexto se o cliente responder.
//
// Isolado de propósito: não usa nada da cobrança CelCash nem do webhook.
// Autenticação: mesmo padrão de process-celcash-billing-queue.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import {
  fromBempV2,
  isReminderDue,
  isWithinSendWindow,
  renderReminder,
  tolerantPhoneMatch,
  type ReminderAppointment,
} from "./logic.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
};

const BEMP_V2 = "https://api.bemp.app/api/v2";
const EVAL_INTERVAL_MIN = 10; // ~6 consultas/hora por tenant: bem abaixo da cota da Bemp
const EVAL_SLACK_MIN = 15; // busca um pouco além da janela pra não perder nada entre rodadas
const SEND_GAP_MIN_MS = 40_000; // espaçamento entre lembretes de pessoas diferentes
const SEND_GAP_MAX_MS = 80_000;
const ACTIVE_STATUSES = ["open", "confirmed"];

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

async function fetchBempAppointments(token: string, fromIso: string, toIso: string, salonId: number | null): Promise<ReminderAppointment[]> {
  const out: ReminderAppointment[] = [];
  let page: number | null = 1;
  for (let guard = 0; page && guard < 20; guard++) {
    const qs = new URLSearchParams();
    if (salonId) qs.append("salon_id[eq]", String(salonId));
    for (const s of ACTIVE_STATUSES) qs.append("status[in][]", s);
    qs.append("start_time[gte]", fromIso);
    qs.append("start_time[lt]", toIso);
    qs.append("limit", "100");
    qs.append("page", String(page));
    const res = await fetch(`${BEMP_V2}/appointments?${qs.toString()}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`Bemp v2 /appointments ${res.status}: ${text.slice(0, 300)}`);
    }
    const data = await res.json();
    for (const a of data?.appointments ?? []) out.push(fromBempV2(a));
    page = data?.meta?.next_page ?? null;
  }
  return out;
}

async function evaluateTenant(supabase: any, cfg: any, now: Date): Promise<{ queued: number; error?: string }> {
  const tenant = cfg.tenants;
  const hoursBefore = Number(cfg.hours_before) || 3;
  const from = now.toISOString();
  const to = new Date(now.getTime() + hoursBefore * 3600_000 + EVAL_SLACK_MIN * 60_000).toISOString();

  let appts: ReminderAppointment[];
  try {
    appts = await fetchBempAppointments(String(tenant.bemp_v2_token).trim(), from, to, cfg.salon_id ?? null);
  } catch (e: any) {
    const msg = String(e?.message ?? e).slice(0, 500);
    await supabase.from("appointment_reminder_config").update({ last_evaluated_at: now.toISOString(), last_error: msg }).eq("tenant_id", cfg.tenant_id);
    return { queued: 0, error: msg };
  }

  // Próximo horário livre na fila deste tenant (mantém o espaçamento entre rodadas).
  const { data: lastPending } = await supabase
    .from("appointment_reminders")
    .select("scheduled_at")
    .eq("tenant_id", cfg.tenant_id)
    .eq("status", "pending")
    .order("scheduled_at", { ascending: false })
    .limit(1);
  let slot = Math.max(now.getTime(), lastPending?.[0] ? new Date(lastPending[0].scheduled_at).getTime() + SEND_GAP_MIN_MS : 0);

  // Limite diário (opcional): conta os lembretes já enfileirados hoje (dia de Brasília).
  const dailyLimit = cfg.daily_limit == null ? null : Math.max(0, Number(cfg.daily_limit) || 0);
  let usedToday = 0;
  if (dailyLimit != null) {
    const brtMidnight = new Date(new Date(now.getTime() - 3 * 3600_000).toISOString().slice(0, 10) + "T03:00:00Z");
    const { count } = await supabase
      .from("appointment_reminders")
      .select("id", { count: "exact", head: true })
      .eq("tenant_id", cfg.tenant_id)
      .gte("created_at", brtMidnight.toISOString())
      .neq("status", "skipped");
    usedToday = count ?? 0;
  }

  let queued = 0;
  for (const a of appts) {
    if (dailyLimit != null && usedToday + queued >= dailyLimit) break;
    if (!a.id || !a.phone_e164 || !ACTIVE_STATUSES.includes(a.status)) continue;
    if (!isReminderDue(a.start_time, now, hoursBefore, Number(cfg.min_lead_minutes) || 0)) continue;
    const { error } = await supabase.from("appointment_reminders").insert({
      tenant_id: cfg.tenant_id,
      provider: "bemp",
      appointment_id: a.id,
      reminder_kind: "before_1",
      start_time: new Date(a.start_time).toISOString(),
      phone_e164: a.phone_e164,
      customer_name: a.customer_name,
      professional_name: a.professional_name,
      service_names: a.service_names.join(" + "),
      salon_name: a.salon_name,
      message_text: renderReminder(cfg.message_template, a, now),
      scheduled_at: new Date(slot).toISOString(),
    });
    if (error) {
      // 23505 = já existe lembrete desse agendamento (UNIQUE) — normal, não repete.
      if (error.code !== "23505") console.error(`[Reminders] insert falhou (${cfg.tenant_id}/${a.id}):`, error.message);
      continue;
    }
    queued++;
    slot += SEND_GAP_MIN_MS + Math.random() * (SEND_GAP_MAX_MS - SEND_GAP_MIN_MS);
  }

  await supabase.from("appointment_reminder_config").update({ last_evaluated_at: now.toISOString(), last_error: null }).eq("tenant_id", cfg.tenant_id);
  return { queued };
}

async function sendDue(supabase: any, now: Date, deadline: number): Promise<{ sent: number; errors: number; skipped: number }> {
  let sent = 0, errors = 0, skipped = 0;
  const { data: due } = await supabase
    .from("appointment_reminders")
    .select("*")
    .eq("status", "pending")
    .lte("scheduled_at", now.toISOString())
    .order("scheduled_at", { ascending: true })
    .limit(30);
  if (!due?.length) return { sent, errors, skipped };

  const tenantIds = [...new Set(due.map((r: any) => r.tenant_id))];
  const { data: tenants } = await supabase
    .from("tenants")
    .select("id, status, reminders_enabled, uazapi_url, uazapi_token")
    .in("id", tenantIds);
  const tenantById = new Map((tenants ?? []).map((t: any) => [t.id, t]));
  const { data: cfgs } = await supabase.from("appointment_reminder_config").select("*").in("tenant_id", tenantIds);
  const cfgById = new Map((cfgs ?? []).map((c: any) => [c.tenant_id, c]));
  const { data: allTenants } = await supabase.from("tenants").select("name, whatsapp_number");
  const instanceNumbers = (allTenants ?? []).filter((t: any) => t.whatsapp_number).map((t: any) => ({ name: t.name, number: String(t.whatsapp_number) }));

  const sentThisRun = new Set<string>(); // 1 por tenant por rodada = espaçamento real
  for (const row of due) {
    if (Date.now() > deadline) break;
    if (sentThisRun.has(row.tenant_id)) continue;
    const tenant: any = tenantById.get(row.tenant_id);
    const cfg: any = cfgById.get(row.tenant_id);

    const finish = (status: string, error_message: string | null) =>
      supabase.from("appointment_reminders").update({ status, error_message, ...(status === "sent" ? { sent_at: new Date().toISOString() } : {}) }).eq("id", row.id);

    // Desligou o lembrete, empresa inativa ou fora da janela: não manda.
    if (!tenant || tenant.status !== "active" || !tenant.reminders_enabled || !cfg?.active) {
      await finish("skipped", "lembrete desligado ou empresa inativa");
      skipped++;
      continue;
    }
    if (!isWithinSendWindow(now, cfg.send_window_start, cfg.send_window_end)) continue; // espera a janela
    if (new Date(row.start_time).getTime() - now.getTime() < (Number(cfg.min_lead_minutes) || 0) * 60_000) {
      await finish("skipped", "perto demais do horário do agendamento");
      skipped++;
      continue;
    }
    const self = instanceNumbers.find((t) => tolerantPhoneMatch(row.phone_e164, t.number));
    if (self) {
      await finish("error", `número da instância "${self.name}"`);
      errors++;
      continue;
    }
    const uazapiUrl = tenant.uazapi_url || Deno.env.get("UAZAPI_URL");
    const uazapiToken = tenant.uazapi_token || Deno.env.get("UAZAPI_TOKEN");
    if (!uazapiUrl || !uazapiToken) {
      await finish("error", "sem credenciais UAZAPI");
      errors++;
      continue;
    }

    // Trava contra envio duplo se duas rodadas se sobrepuserem.
    const { data: claimed } = await supabase
      .from("appointment_reminders")
      .update({ status: "sending" })
      .eq("id", row.id)
      .eq("status", "pending")
      .select("id");
    if (!claimed?.length) continue;

    try {
      const phoneDigits = String(row.phone_e164).replace(/\D/g, "");
      const res = await fetch(`${uazapiUrl}/send/text`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json", token: uazapiToken },
        body: JSON.stringify({ number: phoneDigits, text: row.message_text }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        await finish("error", JSON.stringify(data).slice(0, 500));
        errors++;
        continue;
      }
      await supabase.from("chat_messages").insert({ tenant_id: row.tenant_id, phone_number: phoneDigits, role: "assistant", content: row.message_text });
      await finish("sent", null);
      sentThisRun.add(row.tenant_id);
      sent++;
    } catch (e: any) {
      await finish("error", String(e?.message ?? e).slice(0, 500));
      errors++;
    }
  }
  return { sent, errors, skipped };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  // ── MODO TESTE (só admin logado) ─────────────────────────────────────────
  // POST { test_phone, tenant_id } com Authorization: Bearer <JWT do admin>.
  // Busca a agenda real das próximas 48h, monta a mensagem do 1º agendamento
  // com o texto configurado e manda SÓ para test_phone. Não grava fila nem
  // histórico e não fala com nenhum cliente.
  let body: any = null;
  if (req.method === "POST") {
    try { body = await req.clone().json(); } catch { body = null; }
  }
  if (body?.test_phone) {
    const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: userData } = await supabase.auth.getUser(jwt);
    const uid = userData?.user?.id;
    const { data: isAdmin } = uid ? await supabase.rpc("has_role", { _user_id: uid, _role: "admin" }) : { data: false };
    if (!isAdmin) return json({ ok: false, error: "teste só para admin logado" }, 403);

    const tenantId = String(body.tenant_id || "");
    const { data: t } = await supabase.from("tenants").select("id, name, bemp_v2_token, uazapi_url, uazapi_token").eq("id", tenantId).maybeSingle();
    const { data: cfg } = await supabase.from("appointment_reminder_config").select("*").eq("tenant_id", tenantId).maybeSingle();
    if (!t?.bemp_v2_token) return json({ ok: false, error: "empresa sem token Bemp v2" }, 400);
    const now = new Date();
    let appts: ReminderAppointment[] = [];
    try {
      appts = await fetchBempAppointments(String(t.bemp_v2_token).trim(), now.toISOString(), new Date(now.getTime() + 48 * 3600_000).toISOString(), cfg?.salon_id ?? null);
    } catch (e: any) {
      return json({ ok: false, step: "bemp", error: String(e?.message ?? e) }, 502);
    }
    const withPhone = appts.filter((a) => a.phone_e164);
    // Se o número de teste tem agendamento próprio, usa ele (teste ponta a ponta).
    const own = withPhone.find((a) => tolerantPhoneMatch(a.phone_e164!, String(body.test_phone)));
    const sample = own ?? withPhone[0] ?? appts[0];
    if (!sample) return json({ ok: true, appointments_found: 0, sent: false, note: "nenhum agendamento nas próximas 48h" });
    const template = cfg?.message_template || "Oi {nome}! Passando pra lembrar do seu horário {data} às {horario} com {profissional} ({servico}).";
    const text = `[TESTE — lembrete que iria para ${sample.customer_name ?? "cliente"} ${sample.phone_e164 ?? "(sem telefone)"}]\n\n` + renderReminder(template, sample, now);
    const uazapiUrl = t.uazapi_url || Deno.env.get("UAZAPI_URL");
    const uazapiToken = t.uazapi_token || Deno.env.get("UAZAPI_TOKEN");
    const res = await fetch(`${uazapiUrl}/send/text`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json", token: uazapiToken! },
      body: JSON.stringify({ number: String(body.test_phone).replace(/\D/g, ""), text }),
    });
    return json({
      ok: res.ok,
      appointments_found: appts.length,
      with_phone: withPhone.length,
      used_own_appointment: !!own,
      // Diagnóstico (só admin): agenda das próximas 48h, telefone mascarado.
      agenda: appts.map((a) => ({
        id: a.id,
        start: a.start_time,
        status: a.status,
        profissional: a.professional_name,
        servico: a.service_names.join(" + "),
        cliente: a.customer_name,
        tel_final: a.phone_e164 ? a.phone_e164.slice(-4) : null,
      })),
      first_start: sample.start_time,
      sent_to: String(body.test_phone).replace(/\D/g, ""),
      text,
      uazapi_status: res.status,
    });
  }

  // Mesmo padrão do process-celcash-billing-queue. Fail-closed.
  const apikey = req.headers.get("apikey") ?? "";
  const expectedKeys = [Deno.env.get("SUPABASE_PUBLISHABLE_KEY"), Deno.env.get("SUPABASE_ANON_KEY")].filter((k): k is string => !!k);
  let authorized = !!apikey && expectedKeys.includes(apikey);
  const providedSecret = req.headers.get("x-cron-secret");
  if (!authorized && providedSecret) {
    const cronSecret = Deno.env.get("CRON_SECRET");
    if (cronSecret && providedSecret === cronSecret) authorized = true;
    else {
      const { data: internalToken } = await supabase.rpc("get_internal_cron_token");
      authorized = typeof internalToken === "string" && providedSecret === internalToken;
    }
  }
  if (!authorized) return json({ ok: false, error: "unauthorized" }, 401);

  const now = new Date();
  const deadline = Date.now() + 50_000;
  const evaluated: Record<string, unknown> = {};

  try {
    const { data: configs, error } = await supabase
      .from("appointment_reminder_config")
      .select("*, tenants:tenant_id(id, status, api_provider, reminders_enabled, bemp_v2_token)")
      .eq("active", true);
    if (error) return json({ ok: false, error: error.message }, 500);

    for (const cfg of configs ?? []) {
      const t = cfg.tenants;
      if (!t || t.status !== "active" || !t.reminders_enabled) continue;
      if (t.api_provider !== "bemp" || !t.bemp_v2_token) {
        evaluated[cfg.tenant_id] = "sem token Bemp v2";
        continue;
      }
      if (!isWithinSendWindow(now, cfg.send_window_start, cfg.send_window_end)) continue;
      const last = cfg.last_evaluated_at ? new Date(cfg.last_evaluated_at).getTime() : 0;
      if (now.getTime() - last < EVAL_INTERVAL_MIN * 60_000) continue;
      evaluated[cfg.tenant_id] = await evaluateTenant(supabase, cfg, now);
    }

    const result = await sendDue(supabase, now, deadline);
    return json({ ok: true, evaluated, ...result });
  } catch (e: any) {
    console.error("[Reminders] erro geral:", e);
    return json({ ok: false, error: String(e?.message ?? e) }, 500);
  }
});
