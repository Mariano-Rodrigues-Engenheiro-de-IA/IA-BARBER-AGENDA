import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";

/** Chave da OpenAI da própria empresa — só aparece para conta de aluno
 * (account_type = "self_service"). A IA dessa conta usa SOMENTE esta chave;
 * sem ela, a IA não responde. A chave nunca vai para audit_logs (só a
 * versão mascarada). */

function maskKey(key: string): string {
  const k = key.trim();
  if (k.length <= 10) return "••••";
  return `${k.slice(0, 3)}…${k.slice(-4)}`;
}

async function testOpenAiKey(key: string): Promise<{ ok: boolean; message: string }> {
  try {
    const res = await fetch("https://api.openai.com/v1/models", {
      headers: { Authorization: `Bearer ${key}` },
    });
    if (res.ok) return { ok: true, message: "Chave válida." };
    if (res.status === 401) return { ok: false, message: "Chave inválida ou revogada." };
    if (res.status === 429) return { ok: false, message: "A OpenAI recusou por limite ou falta de crédito." };
    return { ok: false, message: `A OpenAI respondeu com erro ${res.status}.` };
  } catch {
    return { ok: false, message: "Não foi possível falar com a OpenAI. Verifique sua internet e tente de novo." };
  }
}

export function OpenAiKeyCard({
  tenantId,
  userId,
  currentKey,
  editable,
  onSaved,
}: {
  tenantId: string;
  userId?: string;
  currentKey: string | null | undefined;
  editable: boolean;
  onSaved: () => void;
}) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const hasKey = !!currentKey && currentKey.trim().length > 0;

  const handleTestCurrent = async () => {
    if (!hasKey) return;
    setBusy(true);
    const r = await testOpenAiKey(currentKey!.trim());
    setBusy(false);
    if (r.ok) toast.success(r.message);
    else toast.error(r.message);
  };

  const handleSave = async () => {
    const key = value.trim();
    if (!key) return toast.error("Cole a chave da OpenAI antes de salvar.");
    setBusy(true);
    const r = await testOpenAiKey(key);
    if (!r.ok) {
      setBusy(false);
      return toast.error(`Chave não salva: ${r.message}`);
    }
    const { error } = await supabase
      .from("tenants")
      .update({ openai_api_key: key } as any)
      .eq("id", tenantId);
    if (error) {
      setBusy(false);
      return toast.error(error.message);
    }
    await supabase.from("audit_logs").insert({
      tenant_id: tenantId, user_id: userId, actor_role: "client",
      action: "edit_openai_key", entity: "tenants", entity_id: tenantId,
      after: { openai_api_key: maskKey(key) },
    });
    setBusy(false);
    setValue("");
    toast.success("Chave da OpenAI salva e validada.");
    onSaved();
  };

  return (
    <div className="glass-card p-5 flex flex-col gap-3">
      <Label>Chave da OpenAI</Label>
      <p className="text-sm text-muted-foreground">
        {hasKey
          ? <>Chave cadastrada: <span className="font-mono">{maskKey(currentKey!)}</span>. A sua IA usa esta chave e o consumo é cobrado na sua conta da OpenAI.</>
          : "Nenhuma chave cadastrada. Enquanto não houver chave, a sua IA não responde no WhatsApp."}
      </p>
      {editable && (
        <div className="flex flex-col sm:flex-row gap-2">
          <Input
            type="password"
            autoComplete="off"
            placeholder="sk-..."
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className="font-mono"
          />
          <Button onClick={handleSave} disabled={busy || !value.trim()}>
            {busy ? "Testando..." : hasKey ? "Trocar chave" : "Salvar chave"}
          </Button>
          {hasKey && (
            <Button variant="outline" onClick={handleTestCurrent} disabled={busy}>
              Testar chave atual
            </Button>
          )}
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        O teste confirma que a chave é válida, mas não mostra se há crédito. Confira o saldo em platform.openai.com.
      </p>
    </div>
  );
}
