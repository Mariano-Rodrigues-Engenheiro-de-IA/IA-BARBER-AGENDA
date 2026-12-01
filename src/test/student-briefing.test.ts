import { describe, it, expect } from "vitest";
import {
  STEPS, TOTAL_STEPS, buildBriefingText, emptyBriefing, emptyPlan, firstIncompleteStep, normalizeBriefing,
} from "../lib/studentBriefing.ts";

// Formulário de briefing da conta de aluno — espelho de formulario.zayloia.com.
describe("etapas", () => {
  it("tem as 19 etapas do formulário original, na ordem", () => {
    expect(TOTAL_STEPS).toBe(19);
    expect(STEPS.map((s) => s.title)).toEqual([
      "Informações básicas", "Localização", "Responsável pelo WhatsApp", "Equipe", "Atendimento infantil",
      "Serviços e comunicação", "PIX e pagamentos", "Agendamento", "POP de Atendimento", "Venda de produtos",
      "Objetivos com IA", "Tom de comunicação", "Identidade da IA", "Redes sociais", "Planos de assinatura",
      "Horário de funcionamento", "Mensagens que a barbearia geralmente dispara", "Perguntas frequentes",
      "Observações gerais",
    ]);
  });
  it("formulário vazio trava nas etapas obrigatórias e libera as opcionais", () => {
    const d = emptyBriefing();
    const blocked = STEPS.map((s, i) => (s.canProceed(d) ? null : i + 1)).filter(Boolean);
    expect(blocked).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 16, 18]);
    expect(firstIncompleteStep(d)).toBe(0);
  });
});

describe("regras condicionais", () => {
  it("PIX pelo WhatsApp exige chave e situações", () => {
    const d = { ...emptyBriefing(), paymentMethods: "Pix", sendsPixWhatsapp: true };
    expect(STEPS[6].canProceed(d)).toBe(false);
    expect(STEPS[6].canProceed({ ...d, pixKey: "123", pixSituations: "produtos" })).toBe(true);
  });
  it("serviços: aceita texto OU 'tenho em imagem', e exige o texto das opções personalizadas", () => {
    const base = { ...emptyBriefing(), presentationStyle: "direto", whenSendPriceTable: "somente_pedido" };
    expect(STEPS[5].canProceed(base)).toBe(false);
    expect(STEPS[5].canProceed({ ...base, serviceValuesImageLater: true })).toBe(true);
    expect(STEPS[5].canProceed({ ...base, serviceValues: "Corte 50", whenSendPriceTable: "nenhuma" })).toBe(false);
    expect(STEPS[5].canProceed({ ...base, serviceValues: "Corte 50", presentationStyle: "personalizado" })).toBe(false);
  });
  it("planos: com assinatura, exige ao menos um plano com nome e benefícios", () => {
    const d = { ...emptyBriefing(), hasSubscriptionPlans: true };
    expect(STEPS[14].canProceed(d)).toBe(false);
    expect(STEPS[14].canProceed({ ...d, subscriptionPlansList: [emptyPlan()] })).toBe(false);
    expect(STEPS[14].canProceed({ ...d, subscriptionPlansList: [{ ...emptyPlan(), nome: "Club", beneficios: "4 cortes" }] })).toBe(true);
  });
  it("POP: 'Não tenho' libera sem descrever", () => {
    expect(STEPS[8].canProceed({ ...emptyBriefing(), hasNoProcess: true })).toBe(true);
  });
});

describe("texto final", () => {
  const d = {
    ...emptyBriefing(),
    barbershopName: "Barbearia Teste",
    barbershopOwner: "João",
    hasReceptionist: true,
    receptionistName: "Ana",
    bookingConduction: "custom",
    bookingConductionCustom: "Pelo telefone",
    delayAction: "reagendar",
    hasNoProcess: true,
    salesProcessText: "texto que não deve aparecer",
    pixKey: "chave que não deve aparecer",
    hasSubscriptionPlans: true,
    subscriptionPlansList: [{ ...emptyPlan(), nome: "Club", beneficios: "4 cortes", contratacao: "link" as const, linkContratacao: "https://x.test" }],
    closingDates: [{ data: "2026-12-25", observacao: "Natal" }],
  };
  const text = buildBriefingText(d);
  it("traz título, seções numeradas e respostas sem o asterisco", () => {
    expect(text.startsWith("FORMULÁRIO PREENCHIDO — Barbearia Teste")).toBe(true);
    expect(text).toContain("1. INFORMAÇÕES BÁSICAS");
    expect(text).toContain("Nome da barbearia: Barbearia Teste");
    expect(text).toContain("Nome da recepcionista: Ana");
  });
  it("múltipla escolha sai com o texto da opção e o complemento", () => {
    expect(text).toContain("Como a IA deve conduzir o agendamento?: Outro (descrever)");
    expect(text).toContain("Descreva como conduzir o agendamento: Pelo telefone");
    expect(text).toContain("Como a IA deve agir em caso de atraso?: Passou do tempo → reagendar");
  });
  it("não mostra campo escondido pela resposta anterior", () => {
    expect(text).toContain("Tem processo de atendimento definido?: Não tenho");
    expect(text).not.toContain("não deve aparecer");
  });
  it("planos e datas de fechamento entram formatados", () => {
    expect(text).toContain("Plano 1: Club");
    expect(text).toContain("Link de contratação: https://x.test");
    expect(text).toContain("- 25/12/2026 — Natal");
  });
});

describe("rascunho vindo do banco", () => {
  it("ignora lixo e completa campo que faltar", () => {
    const d = normalizeBriefing({ barbershopName: "X", hasReceptionist: "sim", subscriptionPlansList: [{ nome: "A", aceitaPix: "x" }, null], desconhecido: 1 });
    expect(d.barbershopName).toBe("X");
    expect(d.hasReceptionist).toBe(false);
    expect(d.subscriptionPlansList).toHaveLength(1);
    expect(d.subscriptionPlansList[0].nome).toBe("A");
    expect(d.subscriptionPlansList[0].aceitaPix).toBe(false);
    expect(normalizeBriefing(null)).toEqual(emptyBriefing());
  });
});
