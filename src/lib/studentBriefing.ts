// Formulário de briefing da conta de aluno (self-service).
//
// Espelha as 19 etapas de formulario.zayloia.com (formulário de barbearia):
// mesmas perguntas, exemplos, opções e regras de obrigatoriedade. Diferença
// deliberada: os anexos (logo, vídeos, imagens) ficaram de fora — aqui o
// resultado é um TEXTO que o aluno copia; onde havia upload existe um lembrete
// ou uma caixa "tenho em imagem".
//
// As etapas são dados (STEPS); a tela (pages/client/Briefing.tsx) só desenha
// o que está aqui, e buildBriefingText monta o texto final a partir dos
// mesmos dados — pergunta nova entra num lugar só.

export type BriefingPlan = {
  nome: string;
  beneficios: string;
  valor: string;
  regras: string;
  cancelamento: string;
  formasPagamento: string;
  aceitaPix: boolean;
  contratacao: "" | "link" | "equipe";
  linkContratacao: string;
  apresentacao: string;
  processoComercial: string;
  campanhaAtiva: boolean;
  qualCampanha: string;
  objecoes: string;
};

export type BriefingClosingDate = { data: string; observacao: string };

export type BriefingData = {
  barbershopName: string;
  barbershopOwner: string;
  barbershopPhone: string;
  ownerPhone: string;
  address: string;
  googleName: string;
  parking: string;
  landmarks: string;
  responsibleName: string;
  responsiblePhone: string;
  barbersAndSchedules: string;
  hasReceptionist: boolean;
  receptionistName: string;
  childrenMinAge: string;
  exclusiveChildrenPro: string;
  kidsArea: string;
  firstHaircutCertificate: string;
  serviceValues: string;
  serviceValuesImageLater: boolean;
  servicesObservations: string;
  presentationStyle: string;
  customPresentation: string;
  whenSendPriceTable: string;
  whenSendPriceTableCustom: string;
  sendsPixWhatsapp: boolean;
  pixKey: string;
  pixSituations: string;
  requestsReceipt: boolean;
  paymentMethods: string;
  bookingApp: string;
  bookingAppLink: string;
  bookingConduction: string;
  bookingConductionCustom: string;
  canWalkIn: string;
  canWalkInCustom: string;
  delayTolerance: string;
  delayAction: string;
  delayActionCustom: string;
  appDifficulty: string;
  appDifficultyProblems: string;
  appDifficultySolutions: string;
  appDifficultyCustom: string;
  cancellationPolicy: string;
  reschedulePolicy: string;
  hasNoProcess: boolean;
  salesProcessText: string;
  sellsProducts: boolean;
  productsDetails: string;
  productsImageLater: boolean;
  aiObjective: string;
  communicationTone: string;
  aiHasName: boolean;
  aiName: string;
  aiAsAssistant: boolean;
  instagram: string;
  tiktok: string;
  hasSubscriptionPlans: boolean;
  subscriptionPlansList: BriefingPlan[];
  operatingHours: string;
  closingDates: BriefingClosingDate[];
  msgPosVenda: string;
  msgLembrete: string;
  msgConfirmacao: string;
  msgRecuperacao: string;
  msgCampanhas: string;
  frequentQuestions: string;
  generalObservations: string;
};

type StrKey = { [K in keyof BriefingData]: BriefingData[K] extends string ? K : never }[keyof BriefingData];
type BoolKey = { [K in keyof BriefingData]: BriefingData[K] extends boolean ? K : never }[keyof BriefingData];
type ShowIf = (d: BriefingData) => boolean;

export type BriefingField =
  | { kind: "text" | "textarea"; key: StrKey; label: string; placeholder?: string; rows?: number; help?: string; showIf?: ShowIf }
  | { kind: "bool"; key: BoolKey; label: string; yesLabel?: string; noLabel?: string; inverted?: boolean; showIf?: ShowIf }
  | { kind: "check"; key: BoolKey; label: string; showIf?: ShowIf }
  | { kind: "choice"; key: StrKey; label: string; options: { value: string; label: string; example?: string }[]; showIf?: ShowIf }
  | { kind: "note"; text: string; showIf?: ShowIf }
  | { kind: "plans"; showIf?: ShowIf }
  | { kind: "closingDates"; label: string; showIf?: ShowIf };

export type BriefingStep = {
  title: string;
  subtitle: string;
  fields: BriefingField[];
  canProceed: (d: BriefingData) => boolean;
};

export const emptyPlan = (): BriefingPlan => ({
  nome: "", beneficios: "", valor: "", regras: "", cancelamento: "", formasPagamento: "",
  aceitaPix: false, contratacao: "", linkContratacao: "", apresentacao: "", processoComercial: "",
  campanhaAtiva: false, qualCampanha: "", objecoes: "",
});

export const emptyBriefing = (): BriefingData => ({
  barbershopName: "", barbershopOwner: "", barbershopPhone: "", ownerPhone: "",
  address: "", googleName: "", parking: "", landmarks: "",
  responsibleName: "", responsiblePhone: "",
  barbersAndSchedules: "", hasReceptionist: false, receptionistName: "",
  childrenMinAge: "", exclusiveChildrenPro: "", kidsArea: "", firstHaircutCertificate: "",
  serviceValues: "", serviceValuesImageLater: false, servicesObservations: "",
  presentationStyle: "", customPresentation: "", whenSendPriceTable: "", whenSendPriceTableCustom: "",
  sendsPixWhatsapp: false, pixKey: "", pixSituations: "", requestsReceipt: false, paymentMethods: "",
  bookingApp: "", bookingAppLink: "", bookingConduction: "", bookingConductionCustom: "",
  canWalkIn: "", canWalkInCustom: "", delayTolerance: "", delayAction: "", delayActionCustom: "",
  appDifficulty: "", appDifficultyProblems: "", appDifficultySolutions: "", appDifficultyCustom: "",
  cancellationPolicy: "", reschedulePolicy: "",
  hasNoProcess: false, salesProcessText: "",
  sellsProducts: false, productsDetails: "", productsImageLater: false,
  aiObjective: "", communicationTone: "",
  aiHasName: false, aiName: "", aiAsAssistant: false,
  instagram: "", tiktok: "",
  hasSubscriptionPlans: false, subscriptionPlansList: [],
  operatingHours: "", closingDates: [],
  msgPosVenda: "", msgLembrete: "", msgConfirmacao: "", msgRecuperacao: "", msgCampanhas: "",
  frequentQuestions: "", generalObservations: "",
});

const has = (v: string) => !!v.trim();

export const STEPS: BriefingStep[] = [
  {
    title: "Informações básicas",
    subtitle: "Vamos conhecer sua barbearia",
    canProceed: (d) => has(d.barbershopName) && has(d.barbershopOwner) && has(d.barbershopPhone) && has(d.ownerPhone),
    fields: [
      { kind: "text", key: "barbershopName", label: "Nome da barbearia *", placeholder: "Ex: Barbearia do João" },
      { kind: "text", key: "barbershopOwner", label: "Quem é o proprietário? *", placeholder: "Nome do proprietário" },
      { kind: "text", key: "barbershopPhone", label: "Telefone da barbearia *", placeholder: "(11) 99999-9999" },
      { kind: "text", key: "ownerPhone", label: "Telefone do proprietário *", placeholder: "(11) 99999-9999" },
      { kind: "note", text: "Logo da barbearia: se tiver o arquivo (PNG, JPG ou SVG), deixe separado." },
    ],
  },
  {
    title: "Localização",
    subtitle: "Onde sua barbearia está localizada?",
    canProceed: (d) => has(d.address) && has(d.googleName) && has(d.parking) && has(d.landmarks),
    fields: [
      { kind: "textarea", key: "address", label: "Endereço completo *", placeholder: "Rua, número, bairro, cidade, CEP", rows: 3 },
      { kind: "text", key: "googleName", label: "Como a barbearia está nomeada no Google? *", placeholder: "Ex: Barbearia do João - Centro" },
      { kind: "textarea", key: "parking", label: "Onde o cliente pode estacionar? *", placeholder: "Ex: Tem estacionamento ao lado da barbearia, rua tem vagas livres...", rows: 3 },
      { kind: "note", text: "Vídeo de como estacionar (opcional): se tiver, deixe separado." },
      { kind: "textarea", key: "landmarks", label: "Pontos de referência *", placeholder: "Ex: Em frente ao mercado X, ao lado da farmácia Y...", rows: 2 },
    ],
  },
  {
    title: "Responsável pelo WhatsApp",
    subtitle: "Quem será acionado para atendimento humano?",
    canProceed: (d) => has(d.responsibleName) && has(d.responsiblePhone),
    fields: [
      { kind: "text", key: "responsibleName", label: "Nome do responsável *" },
      { kind: "text", key: "responsiblePhone", label: "Telefone do responsável *", placeholder: "(11) 99999-9999" },
    ],
  },
  {
    title: "Equipe",
    subtitle: "Liste os profissionais e configure a recepção",
    canProceed: (d) => has(d.barbersAndSchedules) && (!d.hasReceptionist || has(d.receptionistName)),
    fields: [
      {
        kind: "textarea", key: "barbersAndSchedules", label: "Profissionais da barbearia *", rows: 8,
        placeholder: "Liste cada profissional com:\n- Nome\n- Especialidades (corte, barba, pigmentação, infantil, etc.)\n- Folgas (dias da semana ou datas específicas)\n\nEx: João — corte, barba, pigmentação — folga domingo e segunda",
      },
      { kind: "bool", key: "hasReceptionist", label: "Tem recepcionista? *" },
      { kind: "text", key: "receptionistName", label: "Nome da recepcionista *", showIf: (d) => d.hasReceptionist },
    ],
  },
  {
    title: "Atendimento infantil",
    subtitle: "Configurações para crianças",
    canProceed: (d) => has(d.childrenMinAge) && has(d.exclusiveChildrenPro) && has(d.kidsArea) && has(d.firstHaircutCertificate),
    fields: [
      { kind: "text", key: "childrenMinAge", label: "A partir de quantos anos atende crianças? *", placeholder: "Ex: 3 anos, 5 anos, não atende crianças..." },
      { kind: "text", key: "exclusiveChildrenPro", label: "Existe profissional que atende exclusivamente crianças? *", placeholder: "Ex: Sim, o Pedro. Ou: Não, todos atendem." },
      { kind: "text", key: "kidsArea", label: "A barbearia possui área especial para crianças? *", placeholder: "Ex: brinquedos, carrinho, espaço kids..." },
      { kind: "text", key: "firstHaircutCertificate", label: "Entregam certificado de primeiro corte infantil? *", placeholder: "Sim / Não / Detalhes" },
    ],
  },
  {
    title: "Serviços e comunicação",
    subtitle: "Valores, observações e como apresentar",
    canProceed: (d) =>
      (has(d.serviceValues) || d.serviceValuesImageLater) &&
      !!d.presentationStyle &&
      !!d.whenSendPriceTable &&
      (d.whenSendPriceTable !== "nenhuma" || has(d.whenSendPriceTableCustom)) &&
      (d.presentationStyle !== "personalizado" || has(d.customPresentation)),
    fields: [
      { kind: "textarea", key: "serviceValues", label: "Valores dos serviços *", placeholder: "Ex: Corte - R$ 25, Barba - R$ 15...", rows: 4 },
      { kind: "check", key: "serviceValuesImageLater", label: "Tenho a tabela de preços em imagem (deixe o arquivo separado)" },
      {
        kind: "textarea", key: "servicesObservations", label: "Peculiaridades, observações e variações de nomes dos serviços", rows: 4,
        placeholder: "Ex: Realinhamento capilar também pode ser chamado de progressiva, selagem ou alisamento.",
        help: "Ajuda a IA a entender variações de nomenclatura.",
      },
      {
        kind: "choice", key: "presentationStyle", label: "Como deseja que a IA apresente os serviços? *",
        options: [
          { value: "direto", label: "Direto ao ponto", example: "\"Olá, o corte custa R$59,90! Vamos agendar?\"" },
          { value: "personalizado", label: "Personalizado", example: "\"Olá, o corte custa R$59,90 e já inclui lavagem...\"" },
        ],
      },
      { kind: "textarea", key: "customPresentation", label: "Descreva como apresentar cada serviço *", rows: 4, showIf: (d) => d.presentationStyle === "personalizado" },
      {
        kind: "choice", key: "whenSendPriceTable", label: "Quando enviar a tabela de preços? *",
        options: [
          { value: "somente_pedido", label: "Somente se o cliente pedir tabela completa" },
          { value: "pergunta_vaga", label: "Sempre que perguntar de forma vaga (\"quais serviços?\")" },
          { value: "qualquer_servico", label: "Sempre que perguntar qualquer serviço" },
          { value: "nenhuma", label: "Nenhuma das opções" },
        ],
      },
      { kind: "textarea", key: "whenSendPriceTableCustom", label: "Descreva quando enviar a tabela *", placeholder: "Descreva quando enviar a tabela...", rows: 3, showIf: (d) => d.whenSendPriceTable === "nenhuma" },
    ],
  },
  {
    title: "PIX e pagamentos",
    subtitle: "Como funcionam os pagamentos?",
    canProceed: (d) => has(d.paymentMethods) && (!d.sendsPixWhatsapp || (has(d.pixKey) && has(d.pixSituations))),
    fields: [
      { kind: "bool", key: "sendsPixWhatsapp", label: "Envia PIX pelo WhatsApp?" },
      { kind: "text", key: "pixKey", label: "Chave PIX *", placeholder: "CPF, telefone, e-mail ou aleatória", showIf: (d) => d.sendsPixWhatsapp },
      { kind: "textarea", key: "pixSituations", label: "Em quais situações a IA deve enviar a chave PIX? *", placeholder: "Ex: Somente para pagamento de produtos", rows: 3, showIf: (d) => d.sendsPixWhatsapp },
      { kind: "bool", key: "requestsReceipt", label: "A IA deve solicitar comprovante de pagamento?" },
      { kind: "textarea", key: "paymentMethods", label: "Formas de pagamento aceitas *", placeholder: "Ex: Dinheiro, Pix, Cartão débito, Cartão crédito...", rows: 3 },
    ],
  },
  {
    title: "Agendamento",
    subtitle: "Fluxo completo de agendamento",
    canProceed: (d) =>
      !!d.bookingConduction && (d.bookingConduction !== "custom" || has(d.bookingConductionCustom)) &&
      !!d.canWalkIn && (d.canWalkIn !== "custom" || has(d.canWalkInCustom)) &&
      has(d.delayTolerance) &&
      !!d.delayAction && (d.delayAction !== "custom" || has(d.delayActionCustom)) &&
      !!d.appDifficulty && (d.appDifficulty !== "custom" || has(d.appDifficultyCustom)) &&
      has(d.cancellationPolicy) && has(d.reschedulePolicy),
    fields: [
      { kind: "text", key: "bookingApp", label: "App de agendamento", placeholder: "Ex: app Barber, Bemp, Trinks...", help: "Deixe em branco se não utiliza app." },
      { kind: "text", key: "bookingAppLink", label: "Link do app *", placeholder: "https://...", showIf: (d) => has(d.bookingApp) },
      {
        kind: "choice", key: "bookingConduction", label: "Como a IA deve conduzir o agendamento? *",
        options: [
          { value: "link_aviso", label: "Envia o link e pede pro cliente avisar quando finalizar" },
          { value: "equipe_finaliza", label: "Coleta os dados e alguém da equipe finaliza" },
          { value: "custom", label: "Outro (descrever)" },
        ],
      },
      { kind: "textarea", key: "bookingConductionCustom", label: "Descreva como conduzir o agendamento *", rows: 2, showIf: (d) => d.bookingConduction === "custom" },
      {
        kind: "choice", key: "canWalkIn", label: "O cliente pode ir sem agendar? *",
        options: [
          { value: "somente_agendado", label: "Não, somente com agendamento" },
          { value: "sem_garantia", label: "Pode ir, mas sem garantia de atendimento" },
          { value: "custom", label: "Outro (descrever)" },
        ],
      },
      { kind: "textarea", key: "canWalkInCustom", label: "Descreva a regra para ir sem agendar *", rows: 2, showIf: (d) => d.canWalkIn === "custom" },
      { kind: "text", key: "delayTolerance", label: "Tempo de tolerância para atraso *", placeholder: "Ex: 10 minutos" },
      {
        kind: "choice", key: "delayAction", label: "Como a IA deve agir em caso de atraso? *",
        options: [
          { value: "reagendar", label: "Passou do tempo → reagendar" },
          { value: "acionar_responsavel", label: "Acionar responsável imediatamente" },
          { value: "tolerancia_extra", label: "Existe tolerância extra aceitável" },
          { value: "custom", label: "Outro (descrever)" },
        ],
      },
      { kind: "textarea", key: "delayActionCustom", label: "Descreva como agir em caso de atraso *", rows: 2, showIf: (d) => d.delayAction === "custom" },
      {
        kind: "choice", key: "appDifficulty", label: "Como agir se o cliente tiver dificuldade no app? *",
        options: [
          { value: "ia_resolve", label: "A IA tenta resolver" },
          { value: "video_tutorial", label: "Enviar vídeo tutorial" },
          { value: "humano", label: "Acionar atendimento humano" },
          { value: "custom", label: "Outro (descrever)" },
        ],
      },
      { kind: "textarea", key: "appDifficultyProblems", label: "Possíveis dificuldades", placeholder: "Possíveis dificuldades...", rows: 2, showIf: (d) => d.appDifficulty === "ia_resolve" },
      { kind: "textarea", key: "appDifficultySolutions", label: "Soluções", placeholder: "Soluções...", rows: 2, showIf: (d) => d.appDifficulty === "ia_resolve" },
      { kind: "textarea", key: "appDifficultyCustom", label: "Descreva como agir na dificuldade com o app *", rows: 2, showIf: (d) => d.appDifficulty === "custom" },
      { kind: "textarea", key: "cancellationPolicy", label: "Procedimento de cancelamento *", placeholder: "Ex: Cliente avisa com X horas, multa, etc.", rows: 3 },
      { kind: "textarea", key: "reschedulePolicy", label: "Procedimento de remarcação *", placeholder: "Ex: Cliente remarca pelo app, limite de remarcações...", rows: 3 },
    ],
  },
  {
    title: "POP de Atendimento",
    subtitle: "Como funciona seu atendimento pelo WhatsApp hoje?",
    canProceed: (d) => d.hasNoProcess || has(d.salesProcessText),
    fields: [
      { kind: "bool", key: "hasNoProcess", label: "Tem processo de atendimento definido?", inverted: true, noLabel: "Não tenho" },
      { kind: "textarea", key: "salesProcessText", label: "Descreva o POP atual", placeholder: "Cliente chama, pergunto disponibilidade, marco...", rows: 4, showIf: (d) => !d.hasNoProcess },
      { kind: "note", text: "Imagem ou vídeo do processo (opcional): se tiver, deixe separado.", showIf: (d) => !d.hasNoProcess },
    ],
  },
  {
    title: "Venda de produtos",
    subtitle: "Sua barbearia vende produtos?",
    canProceed: (d) => !d.sellsProducts || has(d.productsDetails) || d.productsImageLater,
    fields: [
      { kind: "bool", key: "sellsProducts", label: "Vende produtos?" },
      { kind: "textarea", key: "productsDetails", label: "Produtos e valores", placeholder: "Ex: Pomadas R$25, Óleos R$18...", rows: 4, showIf: (d) => d.sellsProducts },
      { kind: "check", key: "productsImageLater", label: "Tenho a lista de produtos em imagem (deixe o arquivo separado)", showIf: (d) => d.sellsProducts },
    ],
  },
  {
    title: "Objetivos com IA",
    subtitle: "Qual seu objetivo com a IA nos próximos meses?",
    canProceed: (d) => has(d.aiObjective),
    fields: [
      { kind: "textarea", key: "aiObjective", label: "Descreva seus objetivos *", placeholder: "Ex: Automatizar agendamentos, aumentar vendas...", rows: 5 },
    ],
  },
  {
    title: "Tom de comunicação",
    subtitle: "Como a IA deve conversar com os clientes?",
    canProceed: (d) => has(d.communicationTone),
    fields: [
      { kind: "textarea", key: "communicationTone", label: "Tom de comunicação *", placeholder: "Ex: descontraído, formal, jovem...", rows: 3 },
    ],
  },
  {
    title: "Identidade da IA",
    subtitle: "Configure o nome e apresentação",
    canProceed: (d) => !d.aiHasName || has(d.aiName),
    fields: [
      { kind: "bool", key: "aiHasName", label: "A IA terá nome?" },
      { kind: "text", key: "aiName", label: "Nome da IA *", placeholder: "Ex: Ana, Carlos...", showIf: (d) => d.aiHasName },
      { kind: "bool", key: "aiAsAssistant", label: "A IA será apresentada como assistente virtual?" },
    ],
  },
  {
    title: "Redes sociais",
    subtitle: "Compartilhe suas redes (opcional)",
    canProceed: () => true,
    fields: [
      { kind: "text", key: "instagram", label: "Instagram", placeholder: "@suabarbearia" },
      { kind: "text", key: "tiktok", label: "TikTok", placeholder: "@suabarbearia" },
    ],
  },
  {
    title: "Planos de assinatura",
    subtitle: "A barbearia possui planos de assinatura?",
    canProceed: (d) =>
      !d.hasSubscriptionPlans ||
      (d.subscriptionPlansList.length > 0 && d.subscriptionPlansList.every((p) => has(p.nome) && has(p.beneficios))),
    fields: [
      { kind: "bool", key: "hasSubscriptionPlans", label: "Possui planos de assinatura?" },
      { kind: "plans", showIf: (d) => d.hasSubscriptionPlans },
    ],
  },
  {
    title: "Horário de funcionamento",
    subtitle: "Horários e datas de fechamento",
    canProceed: (d) => has(d.operatingHours),
    fields: [
      { kind: "textarea", key: "operatingHours", label: "Horários de funcionamento *", placeholder: "Ex: Segunda a Sexta: 8h-18h, Sábado: 8h-16h, Domingo: Fechado", rows: 4 },
      { kind: "closingDates", label: "Datas em que a barbearia ficará fechada nos próximos meses?" },
    ],
  },
  {
    title: "Mensagens que a barbearia geralmente dispara",
    subtitle: "Cadastre as mensagens padrão",
    canProceed: () => true,
    fields: [
      { kind: "textarea", key: "msgPosVenda", label: "Mensagem de pós-venda", placeholder: "Mensagem enviada após o atendimento", rows: 3 },
      { kind: "textarea", key: "msgLembrete", label: "Mensagem de lembrete", placeholder: "Lembrete enviado antes do agendamento", rows: 3 },
      { kind: "textarea", key: "msgConfirmacao", label: "Mensagem de confirmação", placeholder: "Mensagem que confirma o agendamento", rows: 3 },
      { kind: "textarea", key: "msgRecuperacao", label: "Mensagem de recuperação de cliente", placeholder: "Mensagem para reativar cliente inativo", rows: 3 },
      { kind: "textarea", key: "msgCampanhas", label: "Mensagens de campanhas", placeholder: "Promoções, eventos, novidades...", rows: 3 },
    ],
  },
  {
    title: "Perguntas frequentes",
    subtitle: "Quais perguntas os clientes mais fazem?",
    canProceed: (d) => has(d.frequentQuestions),
    fields: [
      { kind: "textarea", key: "frequentQuestions", label: "Perguntas frequentes *", placeholder: "Ex: Tem estacionamento? Aceita cartão? Faz barba?...", rows: 6 },
    ],
  },
  {
    title: "Observações gerais",
    subtitle: "Algo mais que você queira nos contar?",
    canProceed: () => true,
    fields: [
      { kind: "textarea", key: "generalObservations", label: "Observações adicionais", placeholder: "Diferenciais, peculiaridades, qualquer informação relevante...", rows: 6 },
    ],
  },
];

export const TOTAL_STEPS = STEPS.length;

/** Junta o que veio do banco com o formato atual (campo novo ganha o valor
 * padrão; lixo é ignorado). */
export function normalizeBriefing(raw: unknown): BriefingData {
  const base = emptyBriefing();
  if (!raw || typeof raw !== "object") return base;
  const src = raw as Record<string, unknown>;
  const out = base as unknown as Record<string, unknown>;
  for (const key of Object.keys(base)) {
    const def = out[key];
    const val = src[key];
    if (typeof def === "string" && typeof val === "string") out[key] = val;
    else if (typeof def === "boolean" && typeof val === "boolean") out[key] = val;
  }
  if (Array.isArray(src.subscriptionPlansList)) {
    base.subscriptionPlansList = src.subscriptionPlansList
      .filter((p) => p && typeof p === "object")
      .map((p) => {
        const plan = emptyPlan() as unknown as Record<string, unknown>;
        for (const key of Object.keys(plan)) {
          const val = (p as Record<string, unknown>)[key];
          if (typeof plan[key] === typeof val) plan[key] = val;
        }
        return plan as unknown as BriefingPlan;
      });
  }
  if (Array.isArray(src.closingDates)) {
    base.closingDates = src.closingDates
      .filter((c) => c && typeof c === "object")
      .map((c) => ({
        data: typeof (c as any).data === "string" ? (c as any).data : "",
        observacao: typeof (c as any).observacao === "string" ? (c as any).observacao : "",
      }));
  }
  return base;
}

const cleanLabel = (label: string) => label.replace(/\s*\*\s*$/, "").replace(/\?$/, "?").trim();
const yesNo = (v: boolean) => (v ? "Sim" : "Não");

function formatDateBr(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

function planLines(plan: BriefingPlan, index: number): string[] {
  const lines = [`Plano ${index + 1}: ${plan.nome.trim() || "(sem nome)"}`];
  const add = (label: string, value: string) => { if (value.trim()) lines.push(`  ${label}: ${value.trim()}`); };
  add("Benefícios", plan.beneficios);
  add("Valor do plano", plan.valor);
  add("Regras", plan.regras);
  add("Procedimento em caso de cancelamento", plan.cancelamento);
  add("Formas de pagamento", plan.formasPagamento);
  lines.push(`  Aceita PIX: ${yesNo(plan.aceitaPix)}`);
  if (plan.contratacao) lines.push(`  O cliente contrata por: ${plan.contratacao === "link" ? "Link" : "Equipe"}`);
  if (plan.contratacao === "link") add("Link de contratação", plan.linkContratacao);
  add("Como apresentar o plano ao cliente", plan.apresentacao);
  add("Processo comercial / fechamento", plan.processoComercial);
  lines.push(`  Existe campanha ativa: ${yesNo(plan.campanhaAtiva)}`);
  if (plan.campanhaAtiva) add("Qual campanha", plan.qualCampanha);
  add("Principais objeções e como quebrá-las", plan.objecoes);
  return lines;
}

/** Texto final do formulário preenchido — o que o aluno copia. Só entram as
 * perguntas visíveis e respondidas. */
export function buildBriefingText(d: BriefingData): string {
  const out: string[] = [`FORMULÁRIO PREENCHIDO${d.barbershopName.trim() ? ` — ${d.barbershopName.trim()}` : ""}`, ""];
  STEPS.forEach((step, i) => {
    const lines: string[] = [];
    for (const f of step.fields) {
      if (f.showIf && !f.showIf(d)) continue;
      if (f.kind === "note") continue;
      if (f.kind === "text" || f.kind === "textarea") {
        const v = d[f.key].trim();
        if (v) lines.push(`${cleanLabel(f.label)}: ${v}`);
      } else if (f.kind === "bool") {
        const answeredYes = f.inverted ? !d[f.key] : d[f.key];
        lines.push(`${cleanLabel(f.label)}: ${answeredYes ? (f.yesLabel ?? "Sim") : (f.noLabel ?? "Não")}`);
      } else if (f.kind === "check") {
        if (d[f.key]) lines.push(`${cleanLabel(f.label)}: Sim`);
      } else if (f.kind === "choice") {
        const opt = f.options.find((o) => o.value === d[f.key]);
        if (opt) lines.push(`${cleanLabel(f.label)}: ${opt.label}`);
      } else if (f.kind === "plans") {
        d.subscriptionPlansList.forEach((plan, idx) => lines.push(...planLines(plan, idx)));
      } else if (f.kind === "closingDates") {
        const dates = d.closingDates.filter((c) => c.data || c.observacao.trim());
        if (dates.length) {
          lines.push(`${cleanLabel(f.label)}`);
          dates.forEach((c) => lines.push(`  - ${formatDateBr(c.data) || "(sem data)"}${c.observacao.trim() ? ` — ${c.observacao.trim()}` : ""}`));
        }
      }
    }
    if (lines.length) out.push(`${i + 1}. ${step.title.toUpperCase()}`, ...lines, "");
  });
  return out.join("\n").trim() + "\n";
}

/** Primeira etapa que ainda não pode avançar (ou -1 se todas estão completas). */
export function firstIncompleteStep(d: BriefingData): number {
  return STEPS.findIndex((s) => !s.canProceed(d));
}
