import { useEffect, useMemo, useRef, useState } from "react";
import { Navigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth, useModulePermission } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Progress } from "@/components/ui/progress";
import { ArrowLeft, ArrowRight, Copy, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  STEPS, TOTAL_STEPS, buildBriefingText, emptyPlan, firstIncompleteStep, normalizeBriefing,
  type BriefingData, type BriefingField, type BriefingPlan,
} from "@/lib/studentBriefing";

/** Formulário de briefing — só para conta de aluno (self_service).
 * As respostas ficam em tenants.student_briefing (rascunho automático), e a
 * tela final mostra o formulário preenchido em texto para copiar. */

type View = "welcome" | "form" | "done";
type Saved = { formData?: unknown; currentStep?: number; completed?: boolean };

export default function ClientBriefing() {
  const { tenantId } = useAuth();
  const perm = useModulePermission("ai_prompt");

  const { data: tenant, isLoading } = useQuery({
    queryKey: ["client-briefing-tenant", tenantId],
    enabled: !!tenantId,
    queryFn: async () => {
      const { data } = await supabase.from("tenants").select("*").eq("id", tenantId!).single();
      return data as any;
    },
  });

  const [data, setData] = useState<BriefingData>(() => normalizeBriefing(null));
  const [step, setStep] = useState(0);
  const [view, setView] = useState<View>("welcome");
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const loaded = useRef(false);
  const dirty = useRef(false);
  const latest = useRef({ data, step, view });
  latest.current = { data, step, view };

  // Carrega o rascunho uma única vez.
  useEffect(() => {
    if (!tenant || loaded.current) return;
    loaded.current = true;
    const saved = (tenant.student_briefing ?? null) as Saved | null;
    if (!saved) return;
    setData(normalizeBriefing(saved.formData));
    const savedStep = Number.isInteger(saved.currentStep) ? Math.min(Math.max(saved.currentStep as number, 0), TOTAL_STEPS - 1) : 0;
    setStep(savedStep);
    setView(saved.completed ? "done" : "form");
  }, [tenant]);

  const persist = async () => {
    if (!tenantId || !perm.editable) return;
    const snap = latest.current;
    dirty.current = false;
    setSaveState("saving");
    const { error } = await supabase
      .from("tenants")
      .update({
        student_briefing: {
          formData: snap.data,
          currentStep: snap.step,
          completed: snap.view === "done",
          updatedAt: new Date().toISOString(),
        },
      } as any)
      .eq("id", tenantId);
    if (error) {
      dirty.current = true;
      setSaveState("error");
      return;
    }
    setSaveState("saved");
  };

  // Rascunho automático: salva 1,5 s depois da última alteração.
  useEffect(() => {
    if (!loaded.current || !dirty.current) return;
    const timer = setTimeout(() => { void persist(); }, 1500);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, step, view]);

  // Não perder o que foi digitado ao sair da tela.
  useEffect(() => () => { if (dirty.current) void persist(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const update = (patch: Partial<BriefingData>) => {
    dirty.current = true;
    setData((prev) => ({ ...prev, ...patch }));
  };
  const goTo = (nextView: View, nextStep = step) => {
    dirty.current = true;
    setView(nextView);
    setStep(nextStep);
    window.scrollTo({ top: 0 });
  };

  const text = useMemo(() => buildBriefingText(data), [data]);

  if (!perm.visible) return <Navigate to="/app" replace />;
  if (isLoading || !tenant) return <p className="text-muted-foreground">Carregando...</p>;
  if (tenant.account_type !== "self_service") return <Navigate to="/app" replace />;

  const readOnly = !perm.editable;

  if (view === "welcome") {
    return (
      <div className="mx-auto max-w-2xl">
        <div className="glass-card p-8 text-center space-y-4">
          <h1 className="text-2xl font-bold text-foreground">Olá dono de barbearia! 👋</h1>
          <p className="text-muted-foreground">Pronto para levar o nível da sua barbearia?</p>
          <p className="text-sm text-muted-foreground">
            São {TOTAL_STEPS} etapas. Suas respostas ficam salvas: você pode parar e continuar depois.
          </p>
          <Button size="lg" onClick={() => goTo("form", 0)}>
            Começar <ArrowRight className="w-4 h-4 ml-2" />
          </Button>
        </div>
      </div>
    );
  }

  if (view === "done") {
    const copy = async () => {
      try {
        await navigator.clipboard.writeText(text);
        toast.success("Formulário copiado.");
      } catch {
        toast.error("Não foi possível copiar. Selecione o texto e copie manualmente.");
      }
    };
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <div className="glass-card p-6 space-y-4">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div>
              <h1 className="text-xl font-bold text-foreground">Formulário preenchido</h1>
              <p className="text-sm text-muted-foreground">Copie o texto abaixo com todas as suas respostas.</p>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => goTo("form", 0)}>
                <Pencil className="w-4 h-4 mr-2" />Editar respostas
              </Button>
              <Button onClick={copy}><Copy className="w-4 h-4 mr-2" />Copiar formulário</Button>
            </div>
          </div>
          <Textarea readOnly value={text} className="min-h-[60vh] font-mono text-sm" />
        </div>
      </div>
    );
  }

  const current = STEPS[step];
  const canProceed = current.canProceed(data);
  const isLast = step === TOTAL_STEPS - 1;
  const progress = Math.round((step / TOTAL_STEPS) * 100);

  const next = () => {
    if (!canProceed) return;
    if (!isLast) return goTo("form", step + 1);
    const missing = firstIncompleteStep(data);
    if (missing >= 0) {
      toast.error(`Falta preencher a etapa ${missing + 1}: ${STEPS[missing].title}.`);
      return goTo("form", missing);
    }
    goTo("done", step);
  };

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="space-y-2">
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span>Etapa {step + 1} de {TOTAL_STEPS}</span>
          <span>
            {saveState === "saving" && "Salvando..."}
            {saveState === "saved" && "Rascunho salvo"}
            {saveState === "error" && <span className="text-destructive">Não foi possível salvar o rascunho</span>}
          </span>
        </div>
        <Progress value={progress} />
      </div>

      <div className="glass-card p-6 space-y-5">
        <div>
          <h1 className="text-xl font-bold text-foreground">{current.title}</h1>
          <p className="text-sm text-muted-foreground">{current.subtitle}</p>
        </div>

        {current.fields.map((field, i) =>
          field.showIf && !field.showIf(data) ? null : (
            <FieldView key={`${step}-${i}`} field={field} data={data} update={update} readOnly={readOnly} />
          ),
        )}

        <div className="flex items-center justify-between pt-2">
          <Button variant="outline" onClick={() => (step === 0 ? goTo("welcome", 0) : goTo("form", step - 1))}>
            <ArrowLeft className="w-4 h-4 mr-2" />Voltar
          </Button>
          <Button onClick={next} disabled={!canProceed}>
            {isLast ? "Finalizar" : "Próximo"}{!isLast && <ArrowRight className="w-4 h-4 ml-2" />}
          </Button>
        </div>
        {!canProceed && (
          <p className="text-xs text-muted-foreground text-right">Preencha os campos com * para continuar.</p>
        )}
      </div>
    </div>
  );
}

function FieldView({
  field, data, update, readOnly,
}: {
  field: BriefingField;
  data: BriefingData;
  update: (patch: Partial<BriefingData>) => void;
  readOnly: boolean;
}) {
  if (field.kind === "note") {
    return <p className="rounded-md border border-dashed border-border p-3 text-sm text-muted-foreground">{field.text}</p>;
  }

  if (field.kind === "text" || field.kind === "textarea") {
    const id = `bf-${field.key}`;
    return (
      <div className="space-y-2">
        <Label htmlFor={id}>{field.label}</Label>
        {field.kind === "text" ? (
          <Input id={id} disabled={readOnly} value={data[field.key]} placeholder={field.placeholder}
            onChange={(e) => update({ [field.key]: e.target.value } as Partial<BriefingData>)} />
        ) : (
          <Textarea id={id} disabled={readOnly} value={data[field.key]} placeholder={field.placeholder} rows={field.rows ?? 3}
            onChange={(e) => update({ [field.key]: e.target.value } as Partial<BriefingData>)} />
        )}
        {field.help && <p className="text-xs text-muted-foreground">{field.help}</p>}
      </div>
    );
  }

  if (field.kind === "bool") {
    const raw = data[field.key];
    const value = (field.inverted ? !raw : raw) ? "sim" : "nao";
    return (
      <div className="space-y-2">
        <Label>{field.label}</Label>
        <RadioGroup
          value={value}
          disabled={readOnly}
          onValueChange={(v) => update({ [field.key]: field.inverted ? v !== "sim" : v === "sim" } as Partial<BriefingData>)}
          className="flex gap-6"
        >
          <div className="flex items-center gap-2">
            <RadioGroupItem value="sim" id={`bf-${field.key}-sim`} />
            <Label htmlFor={`bf-${field.key}-sim`} className="font-normal">{field.yesLabel ?? "Sim"}</Label>
          </div>
          <div className="flex items-center gap-2">
            <RadioGroupItem value="nao" id={`bf-${field.key}-nao`} />
            <Label htmlFor={`bf-${field.key}-nao`} className="font-normal">{field.noLabel ?? "Não"}</Label>
          </div>
        </RadioGroup>
      </div>
    );
  }

  if (field.kind === "check") {
    const id = `bf-${field.key}`;
    return (
      <div className="flex items-start gap-2">
        <Checkbox id={id} disabled={readOnly} checked={data[field.key]}
          onCheckedChange={(c) => update({ [field.key]: c === true } as Partial<BriefingData>)} />
        <Label htmlFor={id} className="font-normal leading-snug">{field.label}</Label>
      </div>
    );
  }

  if (field.kind === "choice") {
    return (
      <div className="space-y-2">
        <Label>{field.label}</Label>
        <RadioGroup value={data[field.key]} disabled={readOnly}
          onValueChange={(v) => update({ [field.key]: v } as Partial<BriefingData>)} className="space-y-2">
          {field.options.map((opt) => (
            <div key={opt.value} className="flex items-start gap-2">
              <RadioGroupItem value={opt.value} id={`bf-${field.key}-${opt.value}`} className="mt-1" />
              <Label htmlFor={`bf-${field.key}-${opt.value}`} className="font-normal leading-snug">
                <span>{opt.label}</span>
                {opt.example && <><br /><span className="text-xs text-muted-foreground">{opt.example}</span></>}
              </Label>
            </div>
          ))}
        </RadioGroup>
      </div>
    );
  }

  if (field.kind === "closingDates") {
    const list = data.closingDates;
    const setList = (next: BriefingData["closingDates"]) => update({ closingDates: next });
    return (
      <div className="space-y-2">
        <Label>{field.label}</Label>
        {list.map((item, idx) => (
          <div key={idx} className="flex flex-col sm:flex-row gap-2">
            <Input type="date" disabled={readOnly} value={item.data} className="sm:w-44"
              onChange={(e) => setList(list.map((c, i) => (i === idx ? { ...c, data: e.target.value } : c)))} />
            <Input disabled={readOnly} value={item.observacao} placeholder="Observação (ex: feriado, viagem)"
              onChange={(e) => setList(list.map((c, i) => (i === idx ? { ...c, observacao: e.target.value } : c)))} />
            <Button type="button" variant="ghost" size="icon" disabled={readOnly} title="Remover"
              onClick={() => setList(list.filter((_, i) => i !== idx))}>
              <Trash2 className="w-4 h-4" />
            </Button>
          </div>
        ))}
        <Button type="button" variant="outline" disabled={readOnly}
          onClick={() => setList([...list, { data: "", observacao: "" }])}>
          <Plus className="w-4 h-4 mr-2" />Adicionar data de fechamento
        </Button>
      </div>
    );
  }

  // field.kind === "plans"
  const plans = data.subscriptionPlansList;
  const setPlans = (next: BriefingPlan[]) => update({ subscriptionPlansList: next });
  const patchPlan = (idx: number, patch: Partial<BriefingPlan>) =>
    setPlans(plans.map((p, i) => (i === idx ? { ...p, ...patch } : p)));
  return (
    <div className="space-y-4">
      {plans.map((plan, idx) => (
        <div key={idx} className="rounded-lg border border-border p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="font-semibold text-foreground">Plano {idx + 1}</h4>
            <Button type="button" variant="ghost" size="icon" disabled={readOnly} title="Remover plano"
              onClick={() => setPlans(plans.filter((_, i) => i !== idx))}>
              <Trash2 className="w-4 h-4" />
            </Button>
          </div>
          <Input disabled={readOnly} placeholder="Nome do plano *" value={plan.nome} onChange={(e) => patchPlan(idx, { nome: e.target.value })} />
          <Textarea disabled={readOnly} rows={2} placeholder="Benefícios *" value={plan.beneficios} onChange={(e) => patchPlan(idx, { beneficios: e.target.value })} />
          <Textarea disabled={readOnly} rows={2} placeholder="Valor do plano" value={plan.valor} onChange={(e) => patchPlan(idx, { valor: e.target.value })} />
          <Textarea disabled={readOnly} rows={2} placeholder="Regras" value={plan.regras} onChange={(e) => patchPlan(idx, { regras: e.target.value })} />
          <Textarea disabled={readOnly} rows={2} placeholder="Procedimento em caso de cancelamento" value={plan.cancelamento} onChange={(e) => patchPlan(idx, { cancelamento: e.target.value })} />
          <Textarea disabled={readOnly} rows={2} placeholder="Formas de pagamento" value={plan.formasPagamento} onChange={(e) => patchPlan(idx, { formasPagamento: e.target.value })} />

          <div className="space-y-2">
            <Label>Aceita PIX?</Label>
            <RadioGroup value={plan.aceitaPix ? "sim" : "nao"} disabled={readOnly}
              onValueChange={(v) => patchPlan(idx, { aceitaPix: v === "sim" })} className="flex gap-6">
              <div className="flex items-center gap-2"><RadioGroupItem value="sim" id={`pl-pix-s-${idx}`} /><Label htmlFor={`pl-pix-s-${idx}`} className="font-normal">Sim</Label></div>
              <div className="flex items-center gap-2"><RadioGroupItem value="nao" id={`pl-pix-n-${idx}`} /><Label htmlFor={`pl-pix-n-${idx}`} className="font-normal">Não</Label></div>
            </RadioGroup>
          </div>

          <div className="space-y-2">
            <Label>O cliente contrata por link ou com a equipe?</Label>
            <RadioGroup value={plan.contratacao} disabled={readOnly}
              onValueChange={(v) => patchPlan(idx, { contratacao: v as BriefingPlan["contratacao"] })} className="flex gap-6">
              <div className="flex items-center gap-2"><RadioGroupItem value="link" id={`pl-ct-l-${idx}`} /><Label htmlFor={`pl-ct-l-${idx}`} className="font-normal">Link</Label></div>
              <div className="flex items-center gap-2"><RadioGroupItem value="equipe" id={`pl-ct-e-${idx}`} /><Label htmlFor={`pl-ct-e-${idx}`} className="font-normal">Equipe</Label></div>
            </RadioGroup>
          </div>
          {plan.contratacao === "link" && (
            <Input disabled={readOnly} placeholder="Link de contratação" value={plan.linkContratacao} onChange={(e) => patchPlan(idx, { linkContratacao: e.target.value })} />
          )}
          <Textarea disabled={readOnly} rows={2} placeholder="Como apresentar o plano ao cliente?" value={plan.apresentacao} onChange={(e) => patchPlan(idx, { apresentacao: e.target.value })} />
          <Textarea disabled={readOnly} rows={2} placeholder="Processo comercial / fechamento" value={plan.processoComercial} onChange={(e) => patchPlan(idx, { processoComercial: e.target.value })} />

          <div className="space-y-2">
            <Label>Existe campanha ativa?</Label>
            <RadioGroup value={plan.campanhaAtiva ? "sim" : "nao"} disabled={readOnly}
              onValueChange={(v) => patchPlan(idx, { campanhaAtiva: v === "sim" })} className="flex gap-6">
              <div className="flex items-center gap-2"><RadioGroupItem value="sim" id={`pl-cp-s-${idx}`} /><Label htmlFor={`pl-cp-s-${idx}`} className="font-normal">Sim</Label></div>
              <div className="flex items-center gap-2"><RadioGroupItem value="nao" id={`pl-cp-n-${idx}`} /><Label htmlFor={`pl-cp-n-${idx}`} className="font-normal">Não</Label></div>
            </RadioGroup>
          </div>
          {plan.campanhaAtiva && (
            <Textarea disabled={readOnly} rows={2} placeholder="Qual campanha?" value={plan.qualCampanha} onChange={(e) => patchPlan(idx, { qualCampanha: e.target.value })} />
          )}
          <Textarea disabled={readOnly} rows={3} placeholder="Principais objeções e como quebrá-las" value={plan.objecoes} onChange={(e) => patchPlan(idx, { objecoes: e.target.value })} />
          <p className="text-xs text-muted-foreground">Imagem do plano (opcional): se tiver, deixe separada.</p>
        </div>
      ))}
      <Button type="button" variant="outline" disabled={readOnly} onClick={() => setPlans([...plans, emptyPlan()])}>
        <Plus className="w-4 h-4 mr-2" />Adicionar plano
      </Button>
    </div>
  );
}
