import { describe, it, expect } from "vitest";
import {
  isWithinSendWindow,
  isReminderDue,
  formatHour,
  formatDayLabel,
  phoneFromParts,
  renderReminder,
  fromBempV2,
} from "../../supabase/functions/appointment-reminders/logic";

// 17/12/2026 10:00 em Brasília = 13:00 UTC
const now = new Date("2026-12-17T13:00:00Z");

describe("janela de envio (Brasília)", () => {
  it("respeita início e fim", () => {
    expect(isWithinSendWindow(now, "08:00", "21:00")).toBe(true);
    expect(isWithinSendWindow(new Date("2026-12-17T10:59:00Z"), "08:00", "21:00")).toBe(false); // 07:59
    expect(isWithinSendWindow(new Date("2026-12-17T11:00:00Z"), "08:00:00", "21:00:00")).toBe(true); // 08:00
    expect(isWithinSendWindow(new Date("2026-12-18T00:00:00Z"), "08:00", "21:00")).toBe(false); // 21:00
  });
});

describe("hora do lembrete", () => {
  it("3h antes: ainda não / já chegou / perto demais", () => {
    expect(isReminderDue("2026-12-17T14:00:00-03:00", now, 3, 30)).toBe(false); // faltam 4h
    expect(isReminderDue("2026-12-17T13:00:00-03:00", now, 3, 30)).toBe(true); // exatamente 3h
    expect(isReminderDue("2026-12-17T11:00:00-03:00", now, 3, 30)).toBe(true); // 1h, atrasado mas ok
    expect(isReminderDue("2026-12-17T10:20:00-03:00", now, 3, 30)).toBe(false); // faltam 20min < 30
  });
  it("antecedência configurável (1h)", () => {
    expect(isReminderDue("2026-12-17T12:00:00-03:00", now, 1, 30)).toBe(false);
    expect(isReminderDue("2026-12-17T11:00:00-03:00", now, 1, 30)).toBe(true);
  });
  it("data inválida nunca dispara", () => {
    expect(isReminderDue("lixo", now, 3, 30)).toBe(false);
  });
});

describe("formatação", () => {
  it("horário e dia", () => {
    expect(formatHour("2026-12-17T14:00:00-03:00")).toBe("14h");
    expect(formatHour("2026-12-17T14:30:00-03:00")).toBe("14h30");
    expect(formatDayLabel("2026-12-17T14:00:00-03:00", now)).toBe("hoje");
    expect(formatDayLabel("2026-12-18T09:00:00-03:00", now)).toBe("amanhã");
    expect(formatDayLabel("2026-12-19T09:00:00-03:00", now)).toBe("sábado, 19/12");
  });
  it("telefone da Bemp", () => {
    expect(phoneFromParts("55", "21", "982481400")).toBe("5521982481400");
    expect(phoneFromParts("", "21", "98248-1400")).toBe("5521982481400");
    expect(phoneFromParts("55", "", "982481400")).toBeNull();
    expect(phoneFromParts("55", "21", "123")).toBeNull();
  });
});

describe("mensagem", () => {
  const appt = fromBempV2({
    id: 991,
    status: "open",
    start_time: "2026-12-17T13:30:00-03:00",
    salon: { id: 3, name: "Don Castro Recreio" },
    professional: { id: 7, name: "Alan " },
    services: [{ id: 1, name: "Corte " }, { id: 2, name: "Barba" }],
    customer: { id: 5, name: "Pedro Augusto Silva", phone_country_code: "55", phone_area_code: "21", phone_number: "999987582" },
  });

  it("converte o item da API v2", () => {
    expect(appt).toMatchObject({ id: "991", professional_name: "Alan", service_names: ["Corte", "Barba"], phone_e164: "5521999987582" });
  });

  it("preenche as variáveis", () => {
    const msg = renderReminder("Oi {nome}! Seu horário {data} às {horario} com {profissional} ({servico}) na {unidade}.", appt, now);
    expect(msg).toBe("Oi Pedro! Seu horário hoje às 13h30 com Alan (Corte + Barba) na Don Castro Recreio.");
  });

  it("sem nome não fica 'Oi !'", () => {
    const msg = renderReminder("Oi {nome}! Lembrete {data} às {horario}.", { ...appt, customer_name: null }, now);
    expect(msg).toBe("Oi! Lembrete hoje às 13h30.");
  });
});
