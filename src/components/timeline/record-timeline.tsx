import { Section } from "@/components/kit/page";
import type { SubjectRef } from "@/lib/crm/subjects";
import { getTimeline } from "@/lib/timeline/queries";

import { ActivityComposer } from "./composer";
import { Timeline } from "./timeline";

/** The "what has happened" card on a detail page: a box to write in, and the history under it. */
export async function RecordTimeline({ workspaceId, subject }: { workspaceId: string; subject: SubjectRef }) {
  const initial = await getTimeline({ workspaceId, subject });
  return (
    <Section title="Activity">
      <ActivityComposer subject={subject} />
      <hr className="my-4 border-line" />
      <Timeline initial={initial} subject={subject} />
    </Section>
  );
}
