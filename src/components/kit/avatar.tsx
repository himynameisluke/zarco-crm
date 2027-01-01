import { firstCharacter, getInitials } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Soft grounds that all take brown text. Picked by name, so a record keeps its colour. */
const GROUNDS = ["#fff3cc", "#e6f3fc", "#e6f4dd", "#fdece5", "#eee9fb", "#e0f3f1", "#f5e9dc"];

function groundFor(name: string) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) | 0;
  return GROUNDS[Math.abs(hash) % GROUNDS.length];
}

type AvatarProps = { name: string; size?: number; className?: string };

/** A person: initials in a circle. Decorative, so always show the name too. */
export function PersonAvatar({ name, size = 28, className }: AvatarProps) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-grid shrink-0 place-items-center rounded-full font-bold text-ink-2 select-none",
        className,
      )}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.39), background: groundFor(name) }}
    >
      {getInitials(...name.split(/\s+/))}
    </span>
  );
}

/** A company: its logo if we have found one, otherwise its first letter. */
export function CompanyLogo({
  name,
  logoUrl,
  size = 28,
  className,
}: AvatarProps & { logoUrl?: string | null }) {
  const style = { width: size, height: size, borderRadius: Math.round(size * 0.28) };
  if (logoUrl) {
    return (
      // A company's own logo, already fetched and stored as a small data: or https: image.
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={logoUrl}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        referrerPolicy="no-referrer"
        className={cn("shrink-0 border border-line-soft bg-white object-contain p-0.5", className)}
        style={style}
      />
    );
  }
  return (
    <span
      aria-hidden
      className={cn("inline-grid shrink-0 place-items-center font-bold text-ink-2 select-none", className)}
      style={{ ...style, fontSize: Math.round(size * 0.44), background: groundFor(name) }}
    >
      {firstCharacter(name) || "?"}
    </span>
  );
}
