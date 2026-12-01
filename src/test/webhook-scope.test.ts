import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  canonicalBrPhone,
  isPlausibleTenantWebhookSecret,
  scopedOwnerDigits,
  scopedWebhookOwnerAllowed,
} from "../../supabase/functions/whatsapp-webhook/webhook-scope.ts";

// Segredo de webhook por empresa (conta de aluno): quem conhece o segredo de
// UMA empresa não pode forjar evento em nome de outra.
const aluno = { id: "t-aluno", whatsapp_number: "5511988887777", status: "active" };
const SECRET = "a".repeat(48);

describe("formato do segredo por empresa", () => {
  it("aceita só 48 caracteres hex minúsculos", () => {
    expect(isPlausibleTenantWebhookSecret(SECRET)).toBe(true);
    expect(isPlausibleTenantWebhookSecret("a".repeat(47))).toBe(false);
    expect(isPlausibleTenantWebhookSecret("A".repeat(48))).toBe(false);
    expect(isPlausibleTenantWebhookSecret("")).toBe(false);
    expect(isPlausibleTenantWebhookSecret(null)).toBe(false);
  });
});

describe("número canônico", () => {
  it("trata 55 e 9º dígito como o mesmo número", () => {
    expect(canonicalBrPhone("5511988887777")).toBe("1188887777");
    expect(canonicalBrPhone("11988887777")).toBe("1188887777");
    expect(canonicalBrPhone("551188887777")).toBe("1188887777");
    expect(canonicalBrPhone("5511988887777@s.whatsapp.net")).toBe("1188887777");
  });
});

describe("requisição presa à empresa do segredo", () => {
  it("aceita quando o owner é o número da própria empresa", () => {
    expect(scopedWebhookOwnerAllowed(aluno, "5511988887777")).toBe(true);
    expect(scopedWebhookOwnerAllowed(aluno, "551188887777")).toBe(true);
  });
  it("recusa owner de outra empresa, inclusive mesmo final em outro DDD", () => {
    expect(scopedWebhookOwnerAllowed(aluno, "5521988887777")).toBe(false);
    expect(scopedWebhookOwnerAllowed(aluno, "5511977776666")).toBe(false);
  });
  it("recusa owner ausente, empresa sem número e empresa inativa (fail-closed)", () => {
    expect(scopedWebhookOwnerAllowed(aluno, "")).toBe(false);
    expect(scopedWebhookOwnerAllowed({ ...aluno, whatsapp_number: null }, "5511988887777")).toBe(false);
    expect(scopedWebhookOwnerAllowed({ ...aluno, status: "inactive" }, "5511988887777")).toBe(false);
    expect(scopedWebhookOwnerAllowed(null, "5511988887777")).toBe(false);
  });
  it("recusa owner montado para enganar o roteamento por últimos 8 dígitos", () => {
    // digitsOnly do roteamento juntaria tudo: o final seria o da vítima.
    const forjado = scopedOwnerDigits("messages", { owner: "5511988887777@5521966665555" });
    expect(scopedWebhookOwnerAllowed(aluno, forjado)).toBe(false);
  });
});

describe("leitura do owner igual à do roteamento", () => {
  it("mensagens: chat.owner > owner > to", () => {
    expect(scopedOwnerDigits("messages", { chat: { owner: "111" }, owner: "222", to: "333" })).toBe("111");
    expect(scopedOwnerDigits("messages", { owner: "222", to: "333" })).toBe("222");
    expect(scopedOwnerDigits("messages", { to: "333" })).toBe("333");
  });
  it("etiquetas: (chat | data.chat | payload).owner > owner, sem usar 'to'", () => {
    expect(scopedOwnerDigits("chat_labels", { data: { chat: { owner: "999" } }, owner: "222" })).toBe("999");
    expect(scopedOwnerDigits("chats.update", { owner: "222", to: "333" })).toBe("222");
    expect(scopedOwnerDigits("chats.update", { to: "333" })).toBe("");
  });
});

describe("whatsapp-webhook usa a trava de escopo", () => {
  const src = readFileSync(resolve(__dirname, "../../supabase/functions/whatsapp-webhook/index.ts"), "utf8");
  it("a checagem do owner roda antes de qualquer tratamento de evento", () => {
    const gate = src.indexOf("scopedWebhookOwnerAllowed(scopedTenant, scopedOwner)");
    expect(gate).toBeGreaterThan(0);
    expect(gate).toBeLessThan(src.indexOf('if (event === "messages.upsert"'));
  });
  it("os quatro pontos que resolvem empresa conferem a empresa do segredo", () => {
    expect(src.split('ignored: "scoped_tenant_mismatch"').length - 1).toBe(4);
  });
  it("segredo por empresa só vale com o segredo global configurado", () => {
    expect(src).toContain('!!Deno.env.get("WHATSAPP_WEBHOOK_SECRET") &&');
  });
});
