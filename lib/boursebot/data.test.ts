import { expect, it } from "vitest";
import { perfOneYear } from "./data";

it("perf. 1 an : clôture d'il y a un an (à 15 jours près), sinon N/D", () => {
  const series = [
    { time: "2025-11-20", value: 800 },
    { time: "2025-11-26", value: 1000 },
    { time: "2026-06-01", value: 1100 },
    { time: "2026-11-27", value: 1200 },
  ];
  expect(perfOneYear(series)).toBeCloseTo(20, 5);
  expect(perfOneYear([{ time: "2026-03-01", value: 900 }, { time: "2026-11-27", value: 1200 }])).toBeNull();
  expect(perfOneYear([{ time: "2025-09-01", value: 900 }, { time: "2026-11-27", value: 1200 }])).toBeNull();
  expect(perfOneYear(undefined)).toBeNull();
});
