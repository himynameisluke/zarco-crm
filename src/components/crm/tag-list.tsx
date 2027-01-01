import { Tag } from "@/components/kit/pill";

/** A few tags, and how many more there are. */
export function TagList({ tags, max }: { tags: readonly string[]; max: number }) {
  if (tags.length === 0) return null;
  const rest = tags.slice(max);
  return (
    <span className="flex flex-wrap gap-1">
      {tags.slice(0, max).map((t) => (
        <Tag key={t}>
          <span className="max-w-32 truncate">{t}</span>
        </Tag>
      ))}
      {rest.length > 0 ? (
        <span className="text-[12.5px] leading-[22px] text-ink-3" title={rest.join(", ")}>
          +{rest.length}
        </span>
      ) : null}
    </span>
  );
}
