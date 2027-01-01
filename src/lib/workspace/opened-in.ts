// The workspace is in a cookie, which every tab shares, so a page that was open
// before somebody switched would save into the workspace they switched to. Each
// page says with this header which workspace it shows, and the server refuses
// to save from one that shows another.

export const OPENED_IN_HEADER = "x-workspace";

/** Whether an action came from a page that shows another workspace. Pages and links do not say, and are never refused. */
export function isFromAnotherWorkspace(headers: Pick<Headers, "get">, currentId: string): boolean {
  const openedIn = headers.get("next-action") ? headers.get(OPENED_IN_HEADER) : null;
  return openedIn !== null && openedIn !== currentId;
}
