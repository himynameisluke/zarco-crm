/** One petal, pointing up from the middle of the drawing. */
const PETAL = "M16 .7c2.5 2.7 3.2 6.2 1.9 10.2h-3.8C12.8 6.9 13.5 3.4 16 .7Z";

/** Nine seeds, each the golden angle on from the last. */
const SEEDS = Array.from({ length: 9 }, (_, i) => {
  const r = 4.35 * Math.sqrt((i + 0.4) / 9);
  const a = i * 2.39996;
  return [(16 + r * Math.cos(a)).toFixed(2), (16 + r * Math.sin(a)).toFixed(2)] as const;
});

const TURNS = Array.from({ length: 12 }, (_, i) => i * 30);

/** The drawing itself, for anything that cannot use the component, such as a PDF. */
export const MARK = {
  petal: PETAL,
  turns: TURNS,
  seeds: SEEDS,
  backPetals: "#f3a11a",
  frontPetals: "#ffc72e",
  face: "#3a2212",
  seed: "#e0a35a",
};

/** Zarco's mark, the sunflower from www.zarcohq.com. */
export function SunMark({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-hidden="true"
      focusable="false"
      style={{ flexShrink: 0, display: "block" }}
    >
      <g fill="#f3a11a">
        {TURNS.map((deg) => (
          <path key={deg} d={PETAL} transform={`rotate(${deg + 15} 16 16)`} />
        ))}
      </g>
      <g fill="#ffc72e">
        {TURNS.map((deg) => (
          <path key={deg} d={PETAL} transform={`rotate(${deg} 16 16)`} />
        ))}
      </g>
      <circle cx="16" cy="16" r="6.5" fill="#3a2212" />
      <g fill="#e0a35a">
        {SEEDS.map(([x, y]) => (
          <circle key={`${x}-${y}`} cx={x} cy={y} r="0.95" />
        ))}
      </g>
    </svg>
  );
}

/** "Zarco" set beside its flower. */
export function Wordmark({ size = 26 }: { size?: number }) {
  return (
    <span className="inline-flex items-center gap-2">
      <SunMark size={size} />
      <span
        className="t-display"
        style={{ fontWeight: 700, fontSize: size * 0.8, letterSpacing: "-0.035em", lineHeight: 1 }}
      >
        Zarco
      </span>
    </span>
  );
}
