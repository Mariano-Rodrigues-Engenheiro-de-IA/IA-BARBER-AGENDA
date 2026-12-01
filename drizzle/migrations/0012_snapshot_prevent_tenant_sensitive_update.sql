-- Snapshot verbatim of the live definition (pg_get_functiondef, 2026-12-01). No behaviour change.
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
    OR NEW.trinks_api_key IS DISTINCT FROM OLD.trinks_api_key
    OR NEW.trinks_establishment_id IS DISTINCT FROM OLD.trinks_establishment_id
    OR NEW.onebeleza_token IS DISTINCT FROM OLD.onebeleza_token
    OR NEW.onebeleza_celular IS DISTINCT FROM OLD.onebeleza_celular
    OR NEW.bemp_token IS DISTINCT FROM OLD.bemp_token
    OR NEW.bemp_domain IS DISTINCT FROM OLD.bemp_domain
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
    OR NEW.kanban_columns IS DISTINCT FROM OLD.kanban_columns
    OR NEW.agent_mode IS DISTINCT FROM OLD.agent_mode
    OR NEW.test_phone_numbers IS DISTINCT FROM OLD.test_phone_numbers
    OR NEW.economic_mode_enabled IS DISTINCT FROM OLD.economic_mode_enabled
    OR NEW.archived IS DISTINCT FROM OLD.archived
    OR NEW.archived_at IS DISTINCT FROM OLD.archived_at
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