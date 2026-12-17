import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { RefreshCw, Save } from "lucide-react";
import { toast } from "sonner";
import {
  DEFAULT_REMINDER_MESSAGE,
  useAppointmentReminders,
  type AppointmentReminderConfig,
} from "@/hooks/useAppointmentReminders";

const STATUS_LABEL: Record<string, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  pending: { label: "Na fila", variant: "secondary" },
  sending: { label: "Enviando", variant: "secondary" },
  sent: { label: "Enviado", variant: "default" },
  error: { label: "Erro", variant: "destructive" },
  skipped: { label: "Não enviado", variant: "outline" },
};

function fmtDateTime(iso: string | null | undefined) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

const hhmm = (t: string | null | undefined) => String(t || "").slice(0, 5);

/** Aba "Lembretes": lembrete automático de agendamento pelo WhatsApp. */
export function AppointmentRemindersSection({ tenantId, editable }: { tenantId: string; editable: boolean }) {
  const { config, loadingConfig, configError, reminders, loadingReminders, refetchReminders, saveConfig } =
    useAppointmentReminders(tenantId);
  const [form, setForm] = useState<AppointmentReminderConfig | null>(null);

  useEffect(() => {
    if (config) setForm({ ...config, send_window_start: hhmm(config.send_window_start), send_window_end: hhmm(config.send_window_end) });
  }, [config]);

  if (configError) {
    return <p className="text-sm text-destructive">Não foi possível carregar os lembretes: {configError.message}</p>;
  }
  if (loadingConfig || !form) return <p className="text-muted-foreground">Carregando...</p>;

  const set = <K extends keyof AppointmentReminderConfig>(k: K, v: AppointmentReminderConfig[K]) =>
    setForm((f) => (f ? { ...f, [k]: v } : f));

  const handleSave = async () => {
    const hours = Number(form.hours_before);
    if (!Number.isFinite(hours) || hours < 0.5 || hours > 48) {
      toast.error("Antecedência precisa ficar entre 0,5 e 48 horas.");
      return;
    }
    if (form.send_window_start >= form.send_window_end) {
      toast.error("O horário inicial de envio precisa ser antes do final.");
      return;
    }
    if (!form.message_template.trim()) {
      toast.error("A mensagem não pode ficar vazia.");
      return;
    }
    try {
      await saveConfig.mutateAsync({ ...form, hours_before: hours, min_lead_minutes: Number(form.min_lead_minutes) || 0 });
      toast.success("Lembretes salvos!");
    } catch (e: any) {
      toast.error(`Erro ao salvar: ${e?.message ?? e}`);
    }
  };

  const sentToday = reminders.filter((r) => r.status === "sent" && r.sent_at && new Date(r.sent_at).toDateString() === new Date().toDateString()).length;

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-border bg-card p-6 space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-foreground">Lembrete de agendamento</h2>
            <p className="text-sm text-muted-foreground mt-1">
              A IA busca os agendamentos na agenda e manda um lembrete no WhatsApp do cliente antes do horário.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground">{form.active ? "Ligado" : "Desligado"}</span>
            <Switch checked={form.active} disabled={!editable} onCheckedChange={(v) => set("active", v)} />
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="hours_before">Enviar quantas horas antes</Label>
            <Input
              id="hours_before"
              type="number"
              min={0.5}
              max={48}
              step={0.5}
              disabled={!editable}
              value={form.hours_before}
              onChange={(e) => set("hours_before", e.target.value as any)}
            />
            <p className="text-xs text-muted-foreground">Ex.: 3 = três horas antes do horário marcado. Aceita meia hora (1,5).</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="min_lead">Não lembrar se faltar menos de (minutos)</Label>
            <Input
              id="min_lead"
              type="number"
              min={0}
              max={600}
              step={5}
              disabled={!editable}
              value={form.min_lead_minutes}
              onChange={(e) => set("min_lead_minutes", e.target.value as any)}
            />
            <p className="text-xs text-muted-foreground">Evita lembrete em cima da hora.</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="win_start">Pode enviar a partir de</Label>
            <Input id="win_start" type="time" disabled={!editable} value={form.send_window_start} onChange={(e) => set("send_window_start", e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="win_end">Pode enviar até</Label>
            <Input id="win_end" type="time" disabled={!editable} value={form.send_window_end} onChange={(e) => set("send_window_end", e.target.value)} />
            <p className="text-xs text-muted-foreground">
              Fora desse horário nada sai. Ex.: corte às 9h com lembrete de 3h sai às {form.send_window_start || "08:00"}.
            </p>
          </div>
        </div>

        <div className="space-y-2">
          <Label htmlFor="message">Mensagem</Label>
          <Textarea
            id="message"
            rows={4}
            disabled={!editable}
            value={form.message_template}
            onChange={(e) => set("message_template", e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            Variáveis: <code>{"{nome}"}</code> <code>{"{data}"}</code> (hoje/amanhã) <code>{"{horario}"}</code>{" "}
            <code>{"{profissional}"}</code> <code>{"{servico}"}</code> <code>{"{unidade}"}</code>
          </p>
          {editable && form.message_template !== DEFAULT_REMINDER_MESSAGE && (
            <button type="button" className="text-xs text-primary underline" onClick={() => set("message_template", DEFAULT_REMINDER_MESSAGE)}>
              Voltar para a mensagem padrão
            </button>
          )}
        </div>

        {config?.last_error && (
          <p className="text-sm text-destructive">Último erro ao buscar a agenda: {config.last_error}</p>
        )}
        {config?.last_evaluated_at && !config.last_error && (
          <p className="text-xs text-muted-foreground">Última consulta à agenda: {fmtDateTime(config.last_evaluated_at)}</p>
        )}

        {editable && (
          <Button onClick={handleSave} disabled={saveConfig.isPending}>
            <Save className="mr-2 h-4 w-4" />
            {saveConfig.isPending ? "Salvando..." : "Salvar"}
          </Button>
        )}
      </div>

      <div className="rounded-xl border border-border bg-card p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-base font-semibold text-foreground">Lembretes</h3>
            <p className="text-sm text-muted-foreground">{sentToday} enviado(s) hoje · últimos 100</p>
          </div>
          <Button variant="outline" size="sm" onClick={() => refetchReminders()}>
            <RefreshCw className="mr-2 h-4 w-4" /> Atualizar
          </Button>
        </div>
        {loadingReminders ? (
          <p className="text-muted-foreground text-sm">Carregando...</p>
        ) : reminders.length === 0 ? (
          <p className="text-muted-foreground text-sm">Nenhum lembrete ainda.</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Agendamento</TableHead>
                  <TableHead>Cliente</TableHead>
                  <TableHead>Profissional / serviço</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Enviado em</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {reminders.map((r) => {
                  const st = STATUS_LABEL[r.status] ?? { label: r.status, variant: "outline" as const };
                  return (
                    <TableRow key={r.id}>
                      <TableCell className="whitespace-nowrap">{fmtDateTime(r.start_time)}</TableCell>
                      <TableCell>
                        <div>{r.customer_name || "—"}</div>
                        <div className="text-xs text-muted-foreground">{r.phone_e164}</div>
                      </TableCell>
                      <TableCell>
                        <div>{r.professional_name || "—"}</div>
                        <div className="text-xs text-muted-foreground">{r.service_names || ""}</div>
                      </TableCell>
                      <TableCell>
                        <Badge variant={st.variant} title={r.error_message ?? undefined}>{st.label}</Badge>
                        {r.error_message && <div className="text-xs text-muted-foreground mt-1 max-w-[220px] truncate">{r.error_message}</div>}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">{r.sent_at ? fmtDateTime(r.sent_at) : r.status === "pending" ? `prev. ${fmtDateTime(r.scheduled_at)}` : "—"}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </div>
    </div>
  );
}
