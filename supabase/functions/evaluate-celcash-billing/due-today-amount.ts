// Valor do lembrete "vence hoje".
//
// ⚠️ Corrigido (02/12, caso real Dom Castro — Robson): o lembrete usava
// overdue_amount_cents, que é a SOMA de todas as cobranças em aberto dos
// últimos 90 dias (ver sync-celcash-overdue). Quem tinha um mês antigo em
// aberto recebia "vence hoje, no valor de R$ 209,80" (2 × R$ 104,90) em vez
// do valor do mês. Agora o lembrete usa só as cobranças com vencimento
// exatamente igual a next_due_date (o dia de hoje). O valor total continua
// sendo o da mensagem de ATRASO, que não muda.
//
// Função pura (sem rede/banco) para poder ser testada isolada.

export function dueTodayAmountCents(sub: {
  next_due_date?: string | null;
  overdue_amount_cents?: number | null;
  raw_payload?: any;
}): number | null {
  const due = String(sub?.next_due_date ?? "");
  const txs = sub?.raw_payload?._debugOverdueTransactions;
  if (!due || !Array.isArray(txs)) return sub?.overdue_amount_cents ?? null;
  const cents = txs
    .filter((t: any) => t && String(t.payday ?? "") === due)
    .reduce((sum: number, t: any) => sum + Math.round(Number(t.value) || 0), 0);
  // Sem cobrança do dia identificável (dado antigo/incompleto): mantém o
  // comportamento anterior em vez de mandar valor vazio.
  return cents > 0 ? cents : sub?.overdue_amount_cents ?? null;
}
