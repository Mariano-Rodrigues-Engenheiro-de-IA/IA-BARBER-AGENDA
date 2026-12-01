// Cria uma CONTA DE ALUNO (self-service) do zero, numa chamada só:
//   1. lê a configuração de webhook de uma instância que já funciona (modelo);
//   2. cria o login do aluno;
//   3. cria uma instância nova na UAZAPI (admintoken);
//   4. configura o webhook dessa instância com um SEGREDO SÓ DELA
//      (tenants.webhook_secret) — nunca o segredo global;
//   5. cria a empresa (account_type = self_service, sem agenda) e vincula o login.
// O número do WhatsApp NÃO é informado aqui: é gravado sozinho quando o aluno
// lê o QR code (função whatsapp-instance, ação "status").
//
// Só administrador pode chamar. Se qualquer passo falhar, desfaz o que já
// criou (login e empresa; a instância é apagada em melhor esforço) e devolve
// em qual passo parou.
//
// body: { name, email, password?, template_tenant_id?, dry_run? }
//   dry_run = true  -> só executa o passo 1 e devolve a configuração lida
//                      (com o segredo mascarado), sem criar nada.
import { createClient } from "npm:@supabase/supabase-js@2";

function buildCorsHeaders(origin: string | null) {
  return {
    "Access-Control-Allow-Origin": origin ?? "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
}

type UazResult = { ok: boolean; status: number; data: any; raw: string };

async function uaz(
  baseUrl: string,
  path: string,
  opts: { method?: string; token?: string; adminToken?: string; body?: unknown } = {},
): Promise<UazResult> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (opts.token) headers.token = opts.token;
  if (opts.adminToken) headers.admintoken = opts.adminToken;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch(`${baseUrl.replace(/\/+$/, "")}${path}`, {
      method: opts.method ?? "GET",
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      signal: ctrl.signal,
    });
    const raw = await res.text();
    let data: any = null;
    try { data = raw ? JSON.parse(raw) : null; } catch { data = null; }
    return { ok: res.ok, status: res.status, data, raw };
  } catch (e) {
    return { ok: false, status: 0, data: null, raw: (e as Error)?.message ?? "erro de rede" };
  } finally {
    clearTimeout(timer);
  }
}

function uazError(r: UazResult): string {
  const msg = r.data?.error ?? r.data?.message ?? r.raw?.slice(0, 200) ?? "";
  return `HTTP ${r.status}${msg ? `: ${typeof msg === "string" ? msg : JSON.stringify(msg).slice(0, 200)}` : ""}`;
}

const WEBHOOK_COPY_KEYS = ["events", "excludeMessages", "addUrlEvents", "addUrlTypesMessages"] as const;

type WebhookTemplate = { url: string; extras: Record<string, unknown> };

/** Extrai, da resposta de GET /webhook, o webhook ativo que aponta para o
 * nosso sistema com o segredo na URL (?token=...). */
function pickWebhookTemplate(data: any): WebhookTemplate | null {
  const list: any[] = Array.isArray(data)
    ? data
    : Array.isArray(data?.webhooks)
      ? data.webhooks
      : data && typeof data === "object"
        ? [data.webhook && typeof data.webhook === "object" ? data.webhook : data]
        : [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    if (item.enabled === false) continue;
    if (typeof item.url !== "string") continue;
    let parsed: URL;
    try { parsed = new URL(item.url); } catch { continue; }
    if (!parsed.searchParams.get("token")) continue;
    const extras: Record<string, unknown> = {};
    for (const key of WEBHOOK_COPY_KEYS) {
      if (item[key] !== undefined && item[key] !== null) extras[key] = item[key];
    }
    return { url: item.url, extras };
  }
  return null;
}

function withToken(url: string, token: string): string {
  const u = new URL(url);
  u.searchParams.set("token", token);
  return u.toString();
}

function maskUrlToken(url: string): string {
  try {
    const u = new URL(url);
    if (u.searchParams.has("token")) u.searchParams.set("token", "***");
    return u.toString();
  } catch {
    return "(url inválida)";
  }
}

function slugify(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "aluno";
}

function randomHex(bytes: number): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
}

function generatePassword(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%&*?";
  let p = "";
  const arr = new Uint32Array(16);
  crypto.getRandomValues(arr);
  for (const n of arr) p += chars[n % chars.length];
  return p;
}

Deno.serve(async (req) => {
  const corsHeaders = buildCorsHeaders(req.headers.get("origin"));
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const authHeader = req.headers.get("Authorization") ?? "";
    if (!authHeader.startsWith("Bearer ")) return json({ error: "Sessão ausente" }, 401);

    const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
    const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY");
    const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!SUPABASE_URL || !ANON_KEY || !SERVICE_KEY) return json({ error: "Configuração do servidor indisponível" }, 500);

    const userClient = createClient(SUPABASE_URL, ANON_KEY, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: userErr } = await userClient.auth.getUser();
    const callerId = userData?.user?.id;
    if (userErr || !callerId) return json({ error: "Sessão inválida ou expirada" }, 401);

    const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: adminRole } = await admin
      .from("user_roles").select("role").eq("user_id", callerId).eq("role", "admin").maybeSingle();
    if (!adminRole) return json({ error: "Apenas administradores podem criar conta de aluno" }, 403);

    const body = await req.json().catch(() => ({}));
    const dryRun = body?.dry_run === true;
    const name = String(body?.name ?? "").trim();
    const email = String(body?.email ?? "").trim().toLowerCase();
    const templateTenantId = typeof body?.template_tenant_id === "string" ? body.template_tenant_id : null;

    if (!dryRun) {
      if (name.length < 2) return json({ error: "Informe o nome do aluno ou do negócio" }, 400);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "E-mail inválido" }, 400);
    }

    const adminToken = Deno.env.get("UAZAPI_ADMIN_TOKEN");
    if (!adminToken && !dryRun) {
      return json({ error: "Falta o segredo UAZAPI_ADMIN_TOKEN nas funções do servidor (token de administrador da UAZAPI)", step: "config" }, 500);
    }

    // ── Passo 1: modelo de webhook, lido de uma instância que já funciona ──
    let candidatesQuery = admin
      .from("tenants")
      .select("id, name, uazapi_url, uazapi_token, account_type, status, created_at")
      .not("uazapi_token", "is", null)
      .not("uazapi_url", "is", null);
    candidatesQuery = templateTenantId
      ? candidatesQuery.eq("id", templateTenantId)
      : candidatesQuery.eq("status", "active").eq("archived", false).order("created_at", { ascending: false }).limit(12);
    const { data: candidates, error: candErr } = await candidatesQuery;
    if (candErr) return json({ error: `Falha ao buscar empresa modelo: ${candErr.message}`, step: "template" }, 500);

    let template: WebhookTemplate | null = null;
    let templateTenant: any = null;
    const tried: string[] = [];
    for (const cand of (candidates ?? []).filter((c: any) => c.account_type !== "self_service").slice(0, 5)) {
      const r = await uaz(cand.uazapi_url, "/webhook", { token: cand.uazapi_token });
      const picked = r.ok ? pickWebhookTemplate(r.data) : null;
      tried.push(`${cand.name}: ${r.ok ? (picked ? "ok" : "sem webhook com ?token= ativo") : uazError(r)}`);
      if (picked) { template = picked; templateTenant = cand; break; }
    }
    if (!template || !templateTenant) {
      return json({
        error: "Não achei nenhuma instância existente com o webhook configurado para copiar. Informe template_tenant_id de uma empresa que funciona.",
        step: "template", tried,
      }, 422);
    }

    if (dryRun) {
      return json({
        ok: true, dry_run: true,
        template_tenant: { id: templateTenant.id, name: templateTenant.name },
        webhook_url: maskUrlToken(template.url),
        webhook_settings: template.extras,
        has_admin_token: !!adminToken,
        tried,
      });
    }

    const baseUrl = String(templateTenant.uazapi_url).replace(/\/+$/, "");
    const webhookSecret = randomHex(24); // 48 hex — formato validado no whatsapp-webhook
    const password = String(body?.password ?? "") || generatePassword();

    // ── Passo 2: login do aluno (falha cedo se o e-mail já existe) ──
    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email, password, email_confirm: true,
    });
    if (createErr || !created?.user) {
      const msg = (createErr?.message ?? "").toLowerCase();
      if (msg.includes("already") || msg.includes("registered") || msg.includes("exists")) {
        return json({ error: "Já existe um login com esse e-mail. Use outro e-mail (não reaproveito login existente para não trocar a empresa de ninguém).", step: "user" }, 409);
      }
      if (msg.includes("weak") || msg.includes("pwned") || msg.includes("password")) {
        return json({ error: "Senha fraca ou já vazada. Deixe a senha em branco para gerar uma automática.", step: "user" }, 400);
      }
      return json({ error: `Falha ao criar o login: ${createErr?.message ?? "erro desconhecido"}`, step: "user" }, 400);
    }
    const userId = created.user.id;

    let instanceToken: string | null = null;
    let tenantId: string | null = null;
    const instanceName = `aluno-${slugify(name)}-${Date.now().toString(36)}`;

    const rollback = async (step: string, message: string, status = 502) => {
      const cleanup: Record<string, string> = {};
      if (tenantId) {
        const { error } = await admin.from("tenants").delete().eq("id", tenantId);
        cleanup.tenant = error ? `não apagada: ${error.message}` : "apagada";
      }
      const { error: delUserErr } = await admin.auth.admin.deleteUser(userId);
      cleanup.user = delUserErr ? `não apagado: ${delUserErr.message}` : "apagado";
      if (instanceToken) {
        const del = await uaz(baseUrl, "/instance", { method: "DELETE", token: instanceToken });
        cleanup.instance = del.ok
          ? "apagada"
          : `NÃO apagada (${uazError(del)}) — apague manualmente na UAZAPI a instância "${instanceName}"`;
      }
      return json({ error: message, step, cleanup }, status);
    };

    // ── Passo 3: instância nova ──
    let init = await uaz(baseUrl, "/instance/init", { method: "POST", adminToken, body: { name: instanceName } });
    if (!init.ok && (init.status === 404 || init.status === 405)) {
      init = await uaz(baseUrl, "/instance/create", { method: "POST", adminToken, body: { name: instanceName } });
    }
    if (!init.ok) {
      return await rollback("instance", `A UAZAPI não criou a instância (${uazError(init)}). Se o plano estiver cheio, libere uma instância ou aumente o plano.`);
    }
    instanceToken =
      (typeof init.data?.token === "string" && init.data.token) ||
      (typeof init.data?.instance?.token === "string" && init.data.instance.token) ||
      null;
    if (!instanceToken) return await rollback("instance", "A UAZAPI criou a instância mas não devolveu o token.");

    // ── Passo 4: webhook com o segredo SÓ desta empresa ──
    const studentWebhookUrl = withToken(template.url, webhookSecret);
    const webhookBody = { enabled: true, url: studentWebhookUrl, ...template.extras };
    let hook = await uaz(baseUrl, "/webhook", { method: "POST", token: instanceToken, body: webhookBody });
    if (!hook.ok) {
      // Instância recém-criada às vezes recusa a 1ª chamada (visto no CRM-BARBER).
      await new Promise((resolve) => setTimeout(resolve, 2500));
      hook = await uaz(baseUrl, "/webhook", { method: "POST", token: instanceToken, body: webhookBody });
    }
    if (!hook.ok) return await rollback("webhook", `Não consegui configurar o webhook da instância (${uazError(hook)}).`);

    const check = await uaz(baseUrl, "/webhook", { token: instanceToken });
    const applied = check.ok ? pickWebhookTemplate(check.data) : null;
    // Confere pelo segredo (a UAZAPI pode devolver a URL com outra formatação).
    let appliedToken: string | null = null;
    try { appliedToken = applied ? new URL(applied.url).searchParams.get("token") : null; } catch { appliedToken = null; }
    if (appliedToken !== webhookSecret) {
      return await rollback("webhook", "O webhook foi enviado mas a UAZAPI não confirmou a configuração com o segredo desta empresa.");
    }

    // ── Passo 5: empresa + vínculo ──
    const { data: tenantRow, error: tenantErr } = await admin
      .from("tenants")
      .insert({
        name,
        slug: `${slugify(name)}-${randomHex(3)}`,
        email,
        status: "active",
        api_provider: "none",
        account_type: "self_service",
        uazapi_url: baseUrl,
        uazapi_token: instanceToken,
        webhook_secret: webhookSecret,
      } as any)
      .select("id")
      .single();
    if (tenantErr || !tenantRow) {
      return await rollback("tenant", `Falha ao criar a empresa: ${tenantErr?.message ?? "erro desconhecido"}`, 500);
    }
    tenantId = tenantRow.id as string;

    const { error: roleErr } = await admin.from("user_roles").upsert(
      { user_id: userId, role: "client" },
      { onConflict: "user_id,role" } as any,
    );
    if (roleErr) return await rollback("link", `Falha ao definir o papel do login: ${roleErr.message}`, 500);

    const { error: linkErr } = await admin.from("tenant_users").insert({ user_id: userId, tenant_id: tenantId });
    if (linkErr) return await rollback("link", `Falha ao vincular o login à empresa: ${linkErr.message}`, 500);

    // Mesmos módulos do cliente comum; "integrations" fica oculto porque a
    // conta de aluno não integra agenda nem mexe na instância.
    const modules = [
      { module: "overview", visibility: "editable" },
      { module: "conversations", visibility: "editable" },
      { module: "followups", visibility: "editable" },
      { module: "crm", visibility: "editable" },
      { module: "ai_prompt", visibility: "editable" },
      { module: "ai_knowledge", visibility: "editable" },
      { module: "integrations", visibility: "hidden" },
      { module: "company_data", visibility: "editable" },
      { module: "tools", visibility: "editable" },
      { module: "connection", visibility: "editable" },
    ].map((m) => ({ tenant_id: tenantId, ...m }));
    const { error: permErr } = await admin.from("tenant_permissions").upsert(modules, { onConflict: "tenant_id,module" });
    if (permErr) return await rollback("link", `Falha ao definir as permissões: ${permErr.message}`, 500);

    await admin.from("audit_logs").insert({
      tenant_id: tenantId, user_id: callerId, actor_role: "admin",
      action: "create_student_account", entity: "tenants", entity_id: tenantId,
      after: { name, email, instance_name: instanceName, template_tenant_id: templateTenant.id },
    });

    return json({
      ok: true,
      tenant_id: tenantId,
      name,
      email,
      password,
      instance_name: instanceName,
      template_tenant: { id: templateTenant.id, name: templateTenant.name },
      webhook_settings: template.extras,
    });
  } catch (e) {
    return json({ error: (e as Error)?.message ?? String(e), step: "unexpected" }, 500);
  }
});
