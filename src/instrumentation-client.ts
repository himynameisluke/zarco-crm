import { onPopState } from "@/components/kit/unsaved";

// Runs before the router starts. The browser tells everyone who listens about
// the Back button in the order they asked, and a form with something typed in it
// has to hear of it before the router takes the form off the page.
window.addEventListener("popstate", onPopState);
