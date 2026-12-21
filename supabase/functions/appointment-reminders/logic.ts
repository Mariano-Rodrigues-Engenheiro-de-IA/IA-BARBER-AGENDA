// Regras puras do lembrete de agendamento (sem rede, sem banco) — testadas em
// src/test/appointment-reminders.test.ts.

export const TZ = "America/Sao_Paulo";

export type ReminderAppointment = {
  id: string;
  status: string;
  start_time: string; // ISO com fuso
  salon_name: string | null;
  professional_name: string | null;
  service_names: string[];
  customer_name: string | null;
  phone_e164: string | null;
};

export type ReminderConfig = {
  hours_before: number;
  min_lead_minutes: number;
  send_window_start: string; // "08:00" ou "08:00:00"
  send_window_end: string;
  message_template: string;
};

function partsInTz(d: Date): { y: string; m: string; day: string; hh: number; mm: number; weekday: string } {
  const fmt = new Intl.DateTimeFormat("pt-BR", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    weekday: "long",
  });
  const p: Record<string, string> = {};
  for (const x of fmt.formatToParts(d)) p[x.type] = x.value;
  return { y: p.year, m: p.month, day: p.day, hh: Number(p.hour), mm: Number(p.minute), weekday: p.weekday };
}

function minutesOf(hhmm: string): number {
  const [h, m] = String(hhmm || "0:0").split(":").map((v) => Number(v) || 0);
  return h * 60 + m;
}

/** Agora está dentro da janela de envio (horário de Brasília)? */
export function isWithinSendWindow(now: Date, start: string, end: string): boolean {
  const p = partsInTz(now);
  const cur = p.hh * 60 + p.mm;
  return cur >= minutesOf(start) && cur < minutesOf(end);
}

/** Já chegou a hora do lembrete e ainda dá tempo (min_lead) até o horário? */
export function isReminderDue(startIso: string, now: Date, hoursBefore: number, minLeadMinutes: number): boolean {
  const start = new Date(startIso).getTime();
  if (!Number.isFinite(start)) return false;
  const remindAt = start - hoursBefore * 3600_000;
  return now.getTime() >= remindAt && start - now.getTime() >= minLeadMinutes * 60_000;
}

/** "14h" / "14h30" no horário de Brasília. */
export function formatHour(iso: string): string {
  const p = partsInTz(new Date(iso));
  return p.mm === 0 ? `${p.hh}h` : `${p.hh}h${String(p.mm).padStart(2, "0")}`;
}

/** "hoje" / "amanhã" / "sexta-feira, 19/12" relativo a agora (Brasília). */
export function formatDayLabel(iso: string, now: Date): string {
  const a = partsInTz(new Date(iso));
  const n = partsInTz(now);
  const tomorrow = partsInTz(new Date(now.getTime() + 86400_000));
  const key = (x: { y: string; m: string; day: string }) => `${x.y}-${x.m}-${x.day}`;
  if (key(a) === key(n)) return "hoje";
  if (key(a) === key(tomorrow)) return "amanhã";
  return `${a.weekday}, ${a.day}/${a.m}`;
}

export function firstName(name: string | null | undefined): string {
  return String(name || "").trim().split(/\s+/)[0] || "";
}

/** Telefone da Bemp (DDI/DDD/número separados) -> só dígitos com DDI. */
export function phoneFromParts(country: unknown, area: unknown, number: unknown): string | null {
  const c = String(country ?? "").replace(/\D/g, "") || "55";
  const a = String(area ?? "").replace(/\D/g, "");
  const n = String(number ?? "").replace(/\D/g, "");
  if (!a || !n) return null;
  const full = `${c}${a}${n}`;
  if (c === "55" && (full.length < 12 || full.length > 13)) return null;
  return full;
}

export function renderReminder(template: string, appt: ReminderAppointment, now: Date): string {
  const nome = firstName(appt.customer_name);
  const vars: Record<string, string> = {
    nome,
    horario: formatHour(appt.start_time),
    data: formatDayLabel(appt.start_time, now),
    profissional: appt.professional_name || "nossa equipe",
    servico: appt.service_names.filter(Boolean).join(" + ") || "seu atendimento",
    unidade: appt.salon_name || "",
  };
  let out = template;
  for (const [k, v] of Object.entries(vars)) {
    out = out.replace(new RegExp(`\\{\\{${k}\\}\\}|\\{${k}\\}`, "gi"), v);
  }
  // "Oi !" quando não tem nome -> "Oi!"
  return out.replace(/\s+([!,.?)])/g, "$1").replace(/[ \t]{2,}/g, " ").trim();
}

/** Converte um item de GET /api/v2/appointments da Bemp. */
export function fromBempV2(a: any): ReminderAppointment {
  const c = a?.customer ?? {};
  return {
    id: String(a?.id ?? ""),
    status: String(a?.status ?? ""),
    start_time: String(a?.start_time ?? ""),
    salon_name: a?.salon?.name ? String(a.salon.name).trim() : null,
    professional_name: a?.professional?.name ? String(a.professional.name).trim() : null,
    service_names: Array.isArray(a?.services) ? a.services.map((s: any) => String(s?.name ?? "").trim()).filter(Boolean) : [],
    customer_name: c?.name ? String(c.name).trim() : null,
    phone_e164: phoneFromParts(c?.phone_country_code, c?.phone_area_code, c?.phone_number),
  };
}

/** Compara dois telefones brasileiros tolerando o "9" extra do celular. */
export function tolerantPhoneMatch(a: string, b: string): boolean {
  const da = String(a ?? "").replace(/\D/g, "");
  const db = String(b ?? "").replace(/\D/g, "");
  if (!da || !db) return false;
  if (da === db) return true;
  const strip9 = (v: string) => (v.length === 13 && v.startsWith("55") ? v.slice(0, 4) + v.slice(5) : v);
  return strip9(da) === strip9(db);
}
