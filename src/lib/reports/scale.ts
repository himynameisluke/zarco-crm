/** Round steps for an axis from zero to at least `max`: about four of them. */
export function axisTicks(max: number, steps = 4): number[] {
  if (!(max > 0)) return [0];
  const rough = max / steps;
  const size = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((n) => n * size).find((n) => n >= rough) ?? 10 * size;
  const ticks: number[] = [];
  for (let i = 0; i * step < max + step; i++) ticks.push(i * step);
  return ticks;
}
