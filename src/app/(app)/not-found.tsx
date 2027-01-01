import { ErrorView } from "@/components/error-view";

export default function NotFound() {
  return (
    <ErrorView title="Nothing here">
      <p>It may have been deleted, or the link may be wrong.</p>
    </ErrorView>
  );
}
