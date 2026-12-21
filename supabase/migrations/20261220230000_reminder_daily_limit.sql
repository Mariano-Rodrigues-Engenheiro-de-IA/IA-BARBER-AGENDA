-- Limite diário de lembretes por tenant (NULL = sem limite).
ALTER TABLE public.appointment_reminder_config
  ADD COLUMN IF NOT EXISTS daily_limit integer CHECK (daily_limit IS NULL OR daily_limit >= 0);
