import { describe, it, expect } from "vitest";
import { appBarberWeekdayName } from "../../supabase/functions/whatsapp-webhook/providers/appbarber/index.ts";

// Caso real (Buzz, 03/12/2026): agendamento "04/12/2026 16:50" virou
// "quinta" na resposta da IA. 04/12/2026 é sexta.
describe("dia da semana do AppBarber", () => {
  it("formato do AppBarber (DD/MM/AAAA HH:MM)", () => {
    expect(appBarberWeekdayName("04/12/2026 16:50")).toBe("sexta-feira");
    expect(appBarberWeekdayName("03/12/2026 09:00")).toBe("quinta-feira");
    expect(appBarberWeekdayName("07/12/2026")).toBe("segunda-feira");
    expect(appBarberWeekdayName("1/1/2027 10:00")).toBe("sexta-feira");
  });
  it("formato ISO", () => {
    expect(appBarberWeekdayName("2026-12-04")).toBe("sexta-feira");
    expect(appBarberWeekdayName("2026-12-06T10:00:00")).toBe("domingo");
  });
  it("não inventa com data inválida ou ausente", () => {
    expect(appBarberWeekdayName("31/02/2026 10:00")).toBeNull();
    expect(appBarberWeekdayName("amanhã")).toBeNull();
    expect(appBarberWeekdayName(null)).toBeNull();
    expect(appBarberWeekdayName("")).toBeNull();
  });
});
