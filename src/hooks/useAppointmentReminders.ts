import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

// Tabelas novas (migration 20261217230000) ainda fora dos tipos gerados.
const db = supabase as any;

export const DEFAULT_REMINDER_MESSAGE =
  "Oi {nome}! Passando pra lembrar do seu horário {data} às {horario} com {profissional} ({servico}). Se precisar remarcar ou cancelar, é só responder aqui.";

export interface AppointmentReminderConfig {
  tenant_id: string;
  active: boolean;
  hours_before: number;
  min_lead_minutes: number;
  send_window_start: string;
  send_window_end: string;
  message_template: string;
  salon_id: number | null;
  last_evaluated_at?: string | null;
  last_error?: string | null;
}

export interface AppointmentReminderRow {
  id: string;
  appointment_id: string;
  start_time: string;
  phone_e164: string;
  customer_name: string | null;
  professional_name: string | null;
  service_names: string | null;
  message_text: string;
  status: "pending" | "sending" | "sent" | "error" | "skipped";
  scheduled_at: string;
  sent_at: string | null;
  error_message: string | null;
}

export function useAppointmentReminders(tenantId: string | undefined) {
  const queryClient = useQueryClient();

  const configQuery = useQuery({
    queryKey: ["appointment-reminder-config", tenantId],
    enabled: !!tenantId,
    queryFn: async (): Promise<AppointmentReminderConfig> => {
      const { data, error } = await db
        .from("appointment_reminder_config")
        .select("*")
        .eq("tenant_id", tenantId!)
        .maybeSingle();
      if (error) throw error;
      return (
        data ?? {
          tenant_id: tenantId!,
          active: false,
          hours_before: 3,
          min_lead_minutes: 30,
          send_window_start: "08:00",
          send_window_end: "21:00",
          message_template: DEFAULT_REMINDER_MESSAGE,
          salon_id: null,
        }
      );
    },
  });

  const remindersQuery = useQuery({
    queryKey: ["appointment-reminders", tenantId],
    enabled: !!tenantId,
    refetchInterval: 60_000,
    queryFn: async (): Promise<AppointmentReminderRow[]> => {
      const { data, error } = await db
        .from("appointment_reminders")
        .select("id, appointment_id, start_time, phone_e164, customer_name, professional_name, service_names, message_text, status, scheduled_at, sent_at, error_message")
        .eq("tenant_id", tenantId!)
        .order("start_time", { ascending: false })
        .limit(100);
      if (error) throw error;
      return data ?? [];
    },
  });

  const saveConfig = useMutation({
    mutationFn: async (cfg: AppointmentReminderConfig) => {
      const payload = {
        tenant_id: tenantId!,
        active: cfg.active,
        hours_before: cfg.hours_before,
        min_lead_minutes: cfg.min_lead_minutes,
        send_window_start: cfg.send_window_start,
        send_window_end: cfg.send_window_end,
        message_template: cfg.message_template,
        salon_id: cfg.salon_id,
      };
      const { error } = await db.from("appointment_reminder_config").upsert(payload, { onConflict: "tenant_id" });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["appointment-reminder-config", tenantId] });
    },
  });

  return {
    config: configQuery.data,
    loadingConfig: configQuery.isLoading,
    configError: configQuery.error as Error | null,
    reminders: remindersQuery.data ?? [],
    loadingReminders: remindersQuery.isLoading,
    refetchReminders: remindersQuery.refetch,
    saveConfig,
  };
}
