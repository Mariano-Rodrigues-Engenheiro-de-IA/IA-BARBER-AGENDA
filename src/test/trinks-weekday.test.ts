import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  trinksWeekdayName,
  trinksDateLabel,
  executeTrinksTool,
} from "../../supabase/functions/whatsapp-webhook/providers/trinks/index";

// 11/12 — Thallys: a IA deduzia o dia da semana e errava. Casos reais da semana 04–10/12.
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const tenant = { id: "t", trinks_api_key: "k", trinks_establishment_id: "1" };
const call = (name: string, args: Record<string, unknown>) => ({ function: { name, arguments: JSON.stringify(args) } });

describe("Trinks — dia da semana calculado por código", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("casos reais: 21/12 é segunda, 19/12 é sábado, 09/12 é quarta, 15/12 é terça", () => {
    expect(trinksWeekdayName("2026-12-21T09:40:00")).toBe("segunda-feira");
    expect(trinksWeekdayName("2026-12-19T11:00:00")).toBe("sábado");
    expect(trinksWeekdayName("2026-12-09T14:00:00")).toBe("quarta-feira");
    expect(trinksWeekdayName("2026-12-15T16:00:00")).toBe("terça-feira");
    expect(trinksWeekdayName("lixo")).toBeNull();
    expect(trinksWeekdayName("2026-02-30")).toBeNull();
  });

  it("rótulo com hoje/amanhã no horário de Brasília", () => {
    const quarta0912_10h = Date.parse("2026-12-09T13:00:00Z"); // 10h BRT
    expect(trinksDateLabel("2026-12-09T16:00:00", quarta0912_10h)).toBe("hoje, quarta-feira, 09/12, às 16h00");
    expect(trinksDateLabel("2026-12-10T09:00:00", quarta0912_10h)).toBe("amanhã, quinta-feira, 10/12, às 09h00");
    expect(trinksDateLabel("2026-12-15T16:00:00", quarta0912_10h)).toBe("terça-feira, 15/12, às 16h00");
    // 22h BRT de quarta ainda é quarta (01h UTC de quinta)
    expect(trinksDateLabel("2026-12-10T09:00:00", Date.parse("2026-12-10T01:00:00Z"))).toBe("amanhã, quinta-feira, 10/12, às 09h00");
  });

  it("criar_agendamento devolve o id intacto + dia da semana pronto", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") return json(200, { id: 553913395 });
      return json(200, { data: [] });
    }));
    const r = await executeTrinksTool(tenant, call("criar_agendamento", {
      clienteId: 15046726, servicoId: 15344185, profissionalId: 415313,
      dataHoraInicio: "2026-12-21T09:40:00", duracaoEmMinutos: 80, valor: 100,
    }), "5516997304829");
    expect(r.id).toBe(553913395);
    expect(r.diaSemana).toBe("segunda-feira");
    expect(r.quando).toContain("segunda-feira, 21/12, às 09h40");
  });

  it("o módulo da Trinks não depende da função de dia da semana de outra API", () => {
    const src = readFileSync(resolve(__dirname, "../../supabase/functions/whatsapp-webhook/providers/trinks/index.ts"), "utf8");
    expect(src).not.toContain("appBarberWeekdayName");
  });
});
