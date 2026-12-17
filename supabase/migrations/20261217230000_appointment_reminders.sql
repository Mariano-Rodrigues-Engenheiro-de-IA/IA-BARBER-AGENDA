-- Lembrete de agendamento (17/12/2026) — primeiro cliente: Don Castro (Bemp).
--
-- Fluxo: a Edge Function appointment-reminders roda a cada 1 minuto (pg_cron).
--  1) A cada ~10 min, por tenant com lembrete ativo, busca a agenda na API v2
--     da Bemp (GET /appointments, filtro por horário) e enfileira 1 lembrete
--     por agendamento quando chega a hora (início - hours_before).
--  2) Toda rodada manda os lembretes já vencidos da fila, espaçados.
-- Isolado da cobrança CelCash: tabelas próprias, função própria.

-- 1) Tenant: token da API v2 da Bemp (bemp_...) e liga/desliga do módulo.
ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS bemp_v2_token text,
  ADD COLUMN IF NOT EXISTS reminders_enabled boolean NOT NULL DEFAULT false;

-- 2) Trava de campos sensíveis: mesma função que está no ar (pg_get_functiondef
--    de 17/12/2026), só acrescentando bemp_v2_token (credenciais) e
--    reminders_enabled (gestão).
CREATE OR REPLACE FUNCTION public.prevent_tenant_sensitive_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_admin boolean;
  v_access boolean;
  v_creds boolean;
  v_manage boolean;
BEGIN
  -- Servidor (service_role) e SQL Editor: sem usuário final, não passam pela trava.
  IF v_uid IS NULL AND coalesce(auth.role(), '') NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  v_admin := public.has_role(v_uid, 'admin');
  IF v_admin THEN
    RETURN NEW;
  END IF;

  v_access := public.staff_has_tenant_access(v_uid, NEW.id);
  v_creds := v_access AND public.staff_has_module(v_uid, 'tenant-credentials');
  v_manage := v_access AND public.staff_has_module(v_uid, 'tenant-manage');

  IF NOT v_creds AND (
       NEW.uazapi_token IS DISTINCT FROM OLD.uazapi_token
    OR NEW.uazapi_url IS DISTINCT FROM OLD.uazapi_url
    OR NEW.whatsapp_number IS DISTINCT FROM OLD.whatsapp_number
    OR NEW.webhook_secret IS DISTINCT FROM OLD.webhook_secret
    OR NEW.trinks_api_key IS DISTINCT FROM OLD.trinks_api_key
    OR NEW.trinks_establishment_id IS DISTINCT FROM OLD.trinks_establishment_id
    OR NEW.onebeleza_token IS DISTINCT FROM OLD.onebeleza_token
    OR NEW.onebeleza_celular IS DISTINCT FROM OLD.onebeleza_celular
    OR NEW.bemp_token IS DISTINCT FROM OLD.bemp_token
    OR NEW.bemp_domain IS DISTINCT FROM OLD.bemp_domain
    OR NEW.bemp_v2_token IS DISTINCT FROM OLD.bemp_v2_token
    OR NEW.frizzar_token IS DISTINCT FROM OLD.frizzar_token
    OR NEW.frizzar_base_url IS DISTINCT FROM OLD.frizzar_base_url
    OR NEW.appbarber_api_key IS DISTINCT FROM OLD.appbarber_api_key
    OR NEW.appbarber_establishment_code IS DISTINCT FROM OLD.appbarber_establishment_code
    OR NEW.appbarber_base_url IS DISTINCT FROM OLD.appbarber_base_url
    OR NEW.celcash_enabled IS DISTINCT FROM OLD.celcash_enabled
    OR NEW.celcash_env IS DISTINCT FROM OLD.celcash_env
    OR NEW.celcash_galax_id IS DISTINCT FROM OLD.celcash_galax_id
    OR NEW.celcash_galax_hash IS DISTINCT FROM OLD.celcash_galax_hash
    OR NEW.api_provider IS DISTINCT FROM OLD.api_provider
  ) THEN
    RAISE EXCEPTION 'Sem permissão para alterar credenciais e integrações desta empresa';
  END IF;

  IF NOT v_manage AND (
       NEW.status IS DISTINCT FROM OLD.status
    OR NEW.slug IS DISTINCT FROM OLD.slug
    OR NEW.account_type IS DISTINCT FROM OLD.account_type
    OR NEW.kanban_columns IS DISTINCT FROM OLD.kanban_columns
    OR NEW.agent_mode IS DISTINCT FROM OLD.agent_mode
    OR NEW.test_phone_numbers IS DISTINCT FROM OLD.test_phone_numbers
    OR NEW.economic_mode_enabled IS DISTINCT FROM OLD.economic_mode_enabled
    OR NEW.archived IS DISTINCT FROM OLD.archived
    OR NEW.archived_at IS DISTINCT FROM OLD.archived_at
    OR NEW.reminders_enabled IS DISTINCT FROM OLD.reminders_enabled
  ) THEN
    RAISE EXCEPTION 'Sem permissão para alterar configurações de gestão desta empresa';
  END IF;

  IF NEW.agent_system_prompt IS DISTINCT FROM OLD.agent_system_prompt
     AND NOT public.can_edit_module(v_uid, NEW.id, 'ai_prompt') THEN
    RAISE EXCEPTION 'Sem permissão para alterar o prompt da IA';
  END IF;

  IF NEW.agent_knowledge_base IS DISTINCT FROM OLD.agent_knowledge_base
     AND NOT public.can_edit_module(v_uid, NEW.id, 'ai_knowledge') THEN
    RAISE EXCEPTION 'Sem permissão para alterar a base de conhecimento da IA';
  END IF;

  IF NEW.agent_settings IS DISTINCT FROM OLD.agent_settings
     AND NOT public.can_edit_module(v_uid, NEW.id, 'ai_prompt') THEN
    RAISE EXCEPTION 'Sem permissão para alterar as configurações do agente';
  END IF;

  RETURN NEW;
END;
$function$;

-- 3) Configuração do lembrete, 1 linha por tenant.
CREATE TABLE IF NOT EXISTS public.appointment_reminder_config (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  active boolean NOT NULL DEFAULT false,
  hours_before numeric(4,2) NOT NULL DEFAULT 3
    CHECK (hours_before >= 0.5 AND hours_before <= 48),
  -- Agendamento que começa em menos que isso não recebe lembrete (ex.: marcado
  -- em cima da hora, ou lembrete atrasado por horário de silêncio).
  min_lead_minutes integer NOT NULL DEFAULT 30
    CHECK (min_lead_minutes >= 0 AND min_lead_minutes <= 600),
  -- Horário de Brasília em que pode sair mensagem. Fora disso, espera.
  send_window_start time NOT NULL DEFAULT '08:00',
  send_window_end time NOT NULL DEFAULT '21:00',
  message_template text NOT NULL DEFAULT
    'Oi {nome}! Passando pra lembrar do seu horário {data} às {horario} com {profissional} ({servico}). Se precisar remarcar ou cancelar, é só responder aqui.',
  -- Unidade da Bemp. NULL = todas as unidades da organização.
  salon_id integer,
  last_evaluated_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (send_window_start < send_window_end)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.appointment_reminder_config TO authenticated;
GRANT ALL ON public.appointment_reminder_config TO service_role;
ALTER TABLE public.appointment_reminder_config ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins manage all appointment_reminder_config"
  ON public.appointment_reminder_config FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Tenant users manage their reminder config"
  ON public.appointment_reminder_config FOR ALL TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()))
  WITH CHECK (tenant_id = public.get_user_tenant_id(auth.uid()));

CREATE TRIGGER update_appointment_reminder_config_updated_at
  BEFORE UPDATE ON public.appointment_reminder_config
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- 4) Fila + histórico: 1 linha por (agendamento, horário, tipo de lembrete).
--    A UNIQUE é o que garante que o mesmo lembrete nunca sai 2 vezes.
CREATE TABLE IF NOT EXISTS public.appointment_reminders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  provider text NOT NULL DEFAULT 'bemp',
  appointment_id text NOT NULL,
  reminder_kind text NOT NULL DEFAULT 'before_1',
  start_time timestamptz NOT NULL,
  phone_e164 text NOT NULL,
  customer_name text,
  professional_name text,
  service_names text,
  salon_name text,
  message_text text NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sending', 'sent', 'error', 'skipped')),
  scheduled_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, provider, appointment_id, reminder_kind, start_time)
);

CREATE INDEX IF NOT EXISTS appointment_reminders_due_idx
  ON public.appointment_reminders (status, scheduled_at);
CREATE INDEX IF NOT EXISTS appointment_reminders_tenant_idx
  ON public.appointment_reminders (tenant_id, start_time DESC);

GRANT SELECT ON public.appointment_reminders TO authenticated;
GRANT ALL ON public.appointment_reminders TO service_role;
ALTER TABLE public.appointment_reminders ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins view all appointment_reminders"
  ON public.appointment_reminders FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Tenant users view their appointment_reminders"
  ON public.appointment_reminders FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()));

-- 5) Cron a cada 1 minuto. Reaproveita a URL e a apikey do cron da fila de
--    cobrança que já está no ar (sem placeholders pra preencher).
DO $$
DECLARE
  v_cmd text;
BEGIN
  SELECT command INTO v_cmd FROM cron.job WHERE jobname = 'celcash-billing-queue-every-minute';
  IF v_cmd IS NULL THEN
    RAISE EXCEPTION 'cron celcash-billing-queue-every-minute não encontrado — não dá pra copiar URL/apikey';
  END IF;
  v_cmd := replace(v_cmd, 'process-celcash-billing-queue', 'appointment-reminders');
  PERFORM cron.schedule('appointment-reminders-every-minute', '* * * * *', v_cmd);
END $$;
