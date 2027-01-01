/** Shown while a page loads, so that a click is answered at once. */
export default function Loading() {
  return (
    <div className="flex-1 animate-pulse p-6" aria-busy="true">
      <span className="sr-only">Loading</span>
      <div className="mb-6 h-7 w-48 rounded-md bg-sunken" />
      <div className="mb-4 h-20 rounded-lg bg-sunken" />
      <div className="h-72 rounded-lg bg-sunken" />
    </div>
  );
}
