// Montants exprimés en milliards (convention financial_ratios des places secondaires).
// Sous 1 milliard, affichage en millions quand l'unité existe : 0,0147 Md GH₵ → « 14,7 M GH₵ » (petites sociétés GSE).

export function formatBillions(
  v: number | null | undefined,
  decimal: (value: number, digits: number) => string,
  units: { bn: string; mn?: string | null; na: string },
): string {
  if (v == null || !Number.isFinite(v)) return units.na;
  if (Math.abs(v) >= 1 || !units.mn || v === 0) return `${decimal(v, Math.abs(v) >= 100 ? 0 : 1)} ${units.bn}`;
  const m = v * 1000;
  return `${decimal(m, Math.abs(m) >= 100 ? 0 : 1)} ${units.mn}`;
}
