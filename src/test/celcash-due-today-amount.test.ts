import { describe, it, expect } from "vitest";
import { dueTodayAmountCents } from "../../supabase/functions/evaluate-celcash-billing/due-today-amount.ts";

// Caso real (Dom Castro, Robson, 30/11): duas cobranças de R$104,90 em
// aberto (30/09 chargeback + 30/11 negada) viravam "vence hoje R$209,80".
describe("valor do lembrete 'vence hoje'", () => {
  const robson = {
    next_due_date: "2026-11-30",
    overdue_amount_cents: 20980,
    raw_payload: { _debugOverdueTransactions: [
      { payday: "2026-09-30", value: 10490, status: "chargeback" },
      { payday: "2026-11-30", value: 10490, status: "denied" },
    ] },
  };
  it("usa só a cobrança que vence hoje, não a soma", () => {
    expect(dueTodayAmountCents(robson)).toBe(10490);
  });
  it("soma quando há mais de uma cobrança no mesmo dia", () => {
    const d = { ...robson, raw_payload: { _debugOverdueTransactions: [
      { payday: "2026-11-30", value: 7590 }, { payday: "2026-11-30", value: "7590" },
    ] } };
    expect(dueTodayAmountCents(d)).toBe(15180);
  });
  it("sem dado das cobranças, mantém o valor anterior", () => {
    expect(dueTodayAmountCents({ ...robson, raw_payload: {} })).toBe(20980);
    expect(dueTodayAmountCents({ ...robson, raw_payload: null })).toBe(20980);
    expect(dueTodayAmountCents({ ...robson, raw_payload: { _debugOverdueTransactions: [{ payday: "2026-10-30", value: 10490 }] } })).toBe(20980);
  });
});
