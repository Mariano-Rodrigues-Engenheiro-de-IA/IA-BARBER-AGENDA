import { Navigate } from "react-router-dom";
import { useModulePermission } from "@/hooks/useAuth";
import { useClientTenant } from "@/hooks/useClientTenant";
import { AppointmentRemindersSection } from "@/components/client/AppointmentRemindersSection";

/** Aba "Lembretes" — só para tenants com o módulo ligado (tenants.reminders_enabled,
 * ligado pelo admin). Usa a mesma permissão da aba "Cobrança" (módulo billing). */
export default function ClientReminders() {
  const perm = useModulePermission("billing");
  const { tenant } = useClientTenant();

  if (!perm.visible) return <Navigate to="/app" replace />;
  if (!tenant) return <p className="text-muted-foreground">Carregando...</p>;
  if (!(tenant as any).reminders_enabled) return <Navigate to="/app" replace />;

  return <AppointmentRemindersSection tenantId={tenant.id} editable={perm.editable} />;
}
