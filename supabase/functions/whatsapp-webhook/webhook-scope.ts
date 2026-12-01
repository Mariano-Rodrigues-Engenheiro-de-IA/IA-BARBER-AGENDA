// Segredo de webhook POR EMPRESA (contas de aluno / self-service).
//
// O segredo global (WHATSAPP_WEBHOOK_SECRET) continua obrigatório e continua
// valendo para as instâncias configuradas com ele. Uma instância de aluno é
// configurada com um segredo só dela (tenants.webhook_secret). Uma requisição
// autenticada por esse segredo fica "presa" àquela empresa: só é processada
// se o número dono da instância (owner) no payload for o número daquela
// empresa. Assim, quem conhece o segredo de UMA empresa não consegue forjar
// evento em nome de outra.
//
// Funções puras (sem rede, sem banco) para poderem ser testadas isoladas.

export type ScopedWebhookTenant = {
  id: string;
  whatsapp_number: string | null;
  status: string | null;
};

const digits = (value: unknown) => String(value ?? "").replace(/\D/g, "");

/** Formato dos segredos gerados por admin-create-student: 48 caracteres hex. */
export function isPlausibleTenantWebhookSecret(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{48}$/.test(value);
}

/** Número brasileiro reduzido a DDD + 8 dígitos (sem 55 e sem o 9º dígito),
 * para comparar o mesmo número escrito de formas diferentes. Comparação
 * EXATA depois de normalizar — de propósito mais rígida que a comparação
 * "últimos 8 dígitos" usada no roteamento geral. */
export function canonicalBrPhone(raw: unknown): string {
  let d = digits(raw);
  if (d.length >= 12 && d.startsWith("55")) d = d.slice(2);
  if (d.length === 11 && d[2] === "9") d = d.slice(0, 2) + d.slice(3);
  return d;
}

export function isChatLabelEvent(event: unknown): boolean {
  return event === "chats.update" || event === "chats.upsert" || event === "chat.update" || event === "chat_labels";
}

/** Lê o "owner" do payload com a MESMA expressão que cada caminho do
 * webhook usa para rotear (mensagens x etiquetas). Tem que ficar idêntico
 * ao roteamento: se divergir, abre brecha entre a checagem e o uso. */
export function scopedOwnerDigits(event: unknown, payload: any): string {
  if (isChatLabelEvent(event)) {
    const chat = payload?.chat || payload?.data?.chat || payload;
    return digits(chat?.owner || payload?.owner || "");
  }
  return digits(payload?.chat?.owner || payload?.owner || payload?.to || "");
}

/** Fail-closed: sem número cadastrado, empresa inativa, owner ausente ou
 * owner diferente => recusa. */
export function scopedWebhookOwnerAllowed(tenant: ScopedWebhookTenant | null, ownerDigits: string): boolean {
  if (!tenant || tenant.status !== "active") return false;
  const own = canonicalBrPhone(tenant.whatsapp_number);
  const got = canonicalBrPhone(ownerDigits);
  if (own.length < 10 || got.length < 10) return false;
  return own === got;
}
