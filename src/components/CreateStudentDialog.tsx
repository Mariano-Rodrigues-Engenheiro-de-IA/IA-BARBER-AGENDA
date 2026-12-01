import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { GraduationCap, Copy } from "lucide-react";
import { toast } from "sonner";

/** Cria uma conta de aluno (self-service) do zero: login, empresa, instância
 * na UAZAPI e webhook com segredo próprio. Só administrador (a função
 * admin-create-student confere de novo no servidor). */
export function CreateStudentDialog() {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ email: string; password: string; name: string } | null>(null);

  const reset = () => { setName(""); setEmail(""); setResult(null); setBusy(false); };

  const handleCreate = async () => {
    if (name.trim().length < 2) return toast.error("Informe o nome do aluno ou do negócio.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return toast.error("E-mail inválido.");
    setBusy(true);
    const { data, error } = await supabase.functions.invoke("admin-create-student", {
      body: { name: name.trim(), email: email.trim() },
    });
    setBusy(false);

    // Em erro HTTP o supabase-js devolve o corpo dentro de error.context.
    let payload: any = data;
    if (error) {
      try { payload = await (error as any).context?.json?.(); } catch { payload = null; }
      const step = payload?.step ? ` (etapa: ${payload.step})` : "";
      const cleanup = payload?.cleanup?.instance && !String(payload.cleanup.instance).startsWith("apagada")
        ? ` ${payload.cleanup.instance}`
        : "";
      return toast.error(`${payload?.error ?? error.message}${step}${cleanup}`, { duration: 15000 });
    }
    if (!payload?.ok) return toast.error(payload?.error ?? "Não foi possível criar a conta.");

    setResult({ email: payload.email, password: payload.password, name: payload.name });
    queryClient.invalidateQueries({ queryKey: ["tenants"] });
    toast.success("Conta de aluno criada.");
  };

  // Não cria nada: só confere se o servidor consegue ler a configuração de
  // webhook de uma instância existente e se o token de administrador existe.
  const handleCheck = async () => {
    setBusy(true);
    const { data, error } = await supabase.functions.invoke("admin-create-student", {
      body: { dry_run: true },
    });
    setBusy(false);
    let payload: any = data;
    if (error) {
      try { payload = await (error as any).context?.json?.(); } catch { payload = null; }
      const tried = Array.isArray(payload?.tried) && payload.tried.length ? ` Tentativas: ${payload.tried.join(" | ")}` : "";
      return toast.error(`${payload?.error ?? error.message}${tried}`, { duration: 20000 });
    }
    const events = Array.isArray(payload?.webhook_settings?.events) ? payload.webhook_settings.events.join(", ") : "(padrão)";
    const excludes = Array.isArray(payload?.webhook_settings?.excludeMessages) ? payload.webhook_settings.excludeMessages.join(", ") : "(nenhum)";
    const msg = `Modelo: ${payload?.template_tenant?.name}. URL: ${payload?.webhook_url}. Eventos: ${events}. Filtros: ${excludes}. Token de administrador da UAZAPI: ${payload?.has_admin_token ? "configurado" : "FALTANDO (UAZAPI_ADMIN_TOKEN)"}.`;
    if (payload?.has_admin_token) toast.success(msg, { duration: 20000 });
    else toast.error(msg, { duration: 20000 });
  };

  const copy = () => {
    if (!result) return;
    navigator.clipboard.writeText(`Email: ${result.email}\nSenha: ${result.password}`);
    toast.success("Acesso copiado.");
  };

  return (
    <>
      <Button variant="outline" onClick={() => { reset(); setOpen(true); }}>
        <GraduationCap className="w-4 h-4 mr-2" />
        Criar conta de aluno
      </Button>
      <Dialog open={open} onOpenChange={(o) => { if (!busy) setOpen(o); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Criar conta de aluno</DialogTitle>
            <DialogDescription>
              Cria o login, a empresa (sem agenda) e uma instância nova na UAZAPI já com o webhook
              configurado. O aluno entra, lê o QR code em Conexão e cola a chave da OpenAI na aba Prompt.
            </DialogDescription>
          </DialogHeader>

          {result ? (
            <div className="space-y-3">
              <p className="text-sm">Conta criada para <strong>{result.name}</strong>. Envie este acesso ao aluno:</p>
              <div className="rounded-md bg-muted p-3 font-mono text-sm break-all">
                <div>Email: {result.email}</div>
                <div>Senha: {result.password}</div>
              </div>
              <p className="text-xs text-muted-foreground">
                A senha não aparece de novo depois de fechar esta janela.
              </p>
              <DialogFooter>
                <Button variant="outline" onClick={copy}><Copy className="w-4 h-4 mr-2" />Copiar acesso</Button>
                <Button onClick={() => setOpen(false)}>Fechar</Button>
              </DialogFooter>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="student-name">Nome do aluno ou do negócio</Label>
                <Input id="student-name" value={name} onChange={(e) => setName(e.target.value)} disabled={busy} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="student-email">E-mail de acesso</Label>
                <Input id="student-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} disabled={busy} />
              </div>
              <DialogFooter>
                <Button variant="ghost" onClick={handleCheck} disabled={busy}>Verificar antes (não cria nada)</Button>
                <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>Cancelar</Button>
                <Button onClick={handleCreate} disabled={busy}>
                  {busy ? "Criando (pode levar alguns segundos)..." : "Criar conta"}
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
