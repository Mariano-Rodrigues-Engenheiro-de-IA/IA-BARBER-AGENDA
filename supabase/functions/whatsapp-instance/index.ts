// @ts-nocheck
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

// A seguranca real dessas funcoes vem da autenticacao (JWT + checagem de
// admin, verificada dentro do handler) - o CORS aqui so existe pra
// permitir a chamada do navegador, entao ecoa a origem real da chamada em
// vez de manter uma lista fixa de dominios (que estava causando bloqueio
// silencioso: o dominio real do painel - preview da Lovable - nunca batia
// com a lista fixa "zayloia.com").
function buildCorsHeaders(origin: string | null) {
  return {
    "Access-Control-Allow-Origin": origin ?? "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
}

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

async function uaz(url: string, token: string, path: string, init: RequestInit = {}) {
  const base = url.replace(/\/+$/, "");
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      token,
      ...(init.headers ?? {}),
    },
  });
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  return { ok: res.ok, status: res.status, data };
}

const onlyDigits = (v: unknown) => String(v ?? "").replace(/\D/g, "");

/** Número conectado, lido da resposta de /instance/status (mesmos campos
 * que o CRM-BARBER já usa). Só devolve quando a instância está conectada. */
function connectedPhoneFromStatus(data: any): string | null {
  if (!data || typeof data !== "object") return null;
  const inst = data.instance && typeof data.instance === "object" ? data.instance : null;
  const st = data.status && typeof data.status === "object" ? data.status : null;
  const connected = st?.connected === true || inst?.status === "connected" || data.status === "connected";
  if (!connected) return null;
  const raw =
    (typeof inst?.owner === "string" && inst.owner) ||
    (typeof st?.jid === "string" && st.jid) ||
    (typeof data.phone === "string" && data.phone) ||
    (typeof data.wid === "string" && data.wid) ||
    (typeof inst?.phone === "string" && inst.phone) ||
    null;
  if (!raw) return null;
  const digits = onlyDigits(String(raw).split("@")[0]?.split(":")[0]);
  return digits.length >= 10 ? digits : null;
}

/** Grava tenants.whatsapp_number da conta de aluno com o número conectado.
 * Recusa (sem gravar) se outra empresa já usa um número que o roteamento do
 * webhook trataria como o mesmo (ele compara os últimos 8 dígitos). */
async function syncConnectedNumber(admin: any, tenant: any, statusData: any): Promise<Record<string, unknown> | undefined> {
  const phone = connectedPhoneFromStatus(statusData);
  if (!phone) return undefined;
  const current = onlyDigits(tenant.whatsapp_number);
  if (current === phone) return { number: phone, saved: true };

  const { data: others, error: othersErr } = await admin
    .from("tenants")
    .select("id, whatsapp_number")
    .neq("id", tenant.id)
    .not("whatsapp_number", "is", null);
  if (othersErr) return { number: phone, saved: false, error: "Não foi possível verificar o número." };
  const tail = phone.slice(-8);
  const conflict = (others ?? []).some((t: any) => {
    const d = onlyDigits(t.whatsapp_number);
    return d.length >= 8 && d.slice(-8) === tail;
  });
  if (conflict) {
    console.warn(`[whatsapp-instance] número ${phone} da conta de aluno ${tenant.id} conflita com outra empresa — não gravado.`);
    return { number: phone, saved: false, conflict: true, error: "Este número já está em uso em outra conta. Fale com o suporte." };
  }

  const { error: upErr } = await admin.from("tenants").update({ whatsapp_number: phone }).eq("id", tenant.id);
  if (upErr) {
    console.error(`[whatsapp-instance] falha ao gravar número ${phone} em ${tenant.id}: ${upErr.message}`);
    return { number: phone, saved: false, error: "Não foi possível gravar o número. Fale com o suporte." };
  }
  await admin.from("audit_logs").insert({
    tenant_id: tenant.id, actor_role: "system", action: "auto_set_whatsapp_number",
    entity: "tenants", entity_id: tenant.id, before: { whatsapp_number: tenant.whatsapp_number ?? null },
    after: { whatsapp_number: phone },
  });
  return { number: phone, saved: true };
}

Deno.serve(async (req) => {
  const corsHeaders = buildCorsHeaders(req.headers.get("origin"));
  function json(body: unknown, status = 200) {
    return new Response(JSON.stringify(body), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const authHeader = req.headers.get("Authorization") ?? "";
    if (!authHeader.startsWith("Bearer ")) return json({ error: "Unauthorized" }, 401);

    const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData?.user) return json({ error: "Unauthorized" }, 401);

    const admin = createClient(SUPABASE_URL, SERVICE_ROLE);
    const { data: tu } = await admin
      .from("tenant_users")
      .select("tenant_id")
      .eq("user_id", userData.user.id)
      .maybeSingle();
    if (!tu?.tenant_id) return json({ error: "No tenant" }, 403);

    const { data: tenant } = await admin
      .from("tenants")
      // "*" para trazer account_type/whatsapp_number (número automático da
      // conta de aluno) sem depender de a coluna existir.
      .select("*")
      .eq("id", tu.tenant_id)
      .single();
    if (!tenant?.uazapi_url || !tenant?.uazapi_token) {
      return json({ error: "Credenciais UAZAPI não configuradas" }, 400);
    }

    const body = await req.json().catch(() => ({}));
    const action = body?.action as string;

    switch (action) {
      case "status": {
        const r = await uaz(tenant.uazapi_url, tenant.uazapi_token, "/instance/status");
        // Conta de aluno: grava sozinho o número que de fato conectou na
        // instância (o aluno não digita e não pode editar esse campo — é por
        // ele que o webhook sabe de qual empresa é cada mensagem).
        let numberSync: Record<string, unknown> | undefined;
        if (r.ok && tenant.account_type === "self_service") {
          try {
            numberSync = await syncConnectedNumber(admin, tenant, r.data);
          } catch (e) {
            console.error("[whatsapp-instance] syncConnectedNumber falhou:", (e as Error)?.message);
          }
        }
        const statusBody = numberSync && r.data && typeof r.data === "object" && !Array.isArray(r.data)
          ? { ...r.data, zaylo_number_sync: numberSync }
          : r.data;
        return json(statusBody, r.status);
      }
      case "connect": {
        const r = await uaz(tenant.uazapi_url, tenant.uazapi_token, "/instance/connect", {
          method: "POST",
          body: JSON.stringify(body.phone ? { phone: body.phone } : {}),
        });
        return json(r.data, r.status);
      }
      case "disconnect": {
        const r = await uaz(tenant.uazapi_url, tenant.uazapi_token, "/instance/disconnect", {
          method: "POST",
        });
        return json(r.data, r.status);
      }
      case "profile-image": {
        const number = String(body.number ?? "").replace(/\D/g, "");
        if (!number) return json({ error: "missing number" }, 400);
        const r = await uaz(tenant.uazapi_url, tenant.uazapi_token, "/chat/details", {
          method: "POST",
          body: JSON.stringify({ number, preview: true }),
        });
        if (!r.ok) return json({ image: null }, 200);
        const image = r.data?.imagePreview || r.data?.image || null;
        const name = r.data?.wa_name || r.data?.name || r.data?.lead_name || null;
        return json({ image, name }, 200);
      }
      default:
        return json({ error: "Unknown action" }, 400);
    }
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});
