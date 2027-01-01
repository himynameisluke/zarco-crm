import { allowedWebHosts } from "@/lib/oauth/redirect-uri";

/**
 * What a page may load and talk to. Scripts run only if they carry this
 * request's nonce, which Next.js puts on its own, so text that somebody managed
 * to get onto a page as a script does nothing.
 *
 * Styles are looser because the interface sets sizes and colours in style
 * attributes. Images can come from any https address: company logos, and the
 * pictures in email. An email shown in a sandboxed iframe lives under the
 * same rules.
 */
export function contentSecurityPolicy({
  nonce,
  path,
  isDevelopment,
  isHttps,
}: {
  nonce: string;
  path: string;
  isDevelopment: boolean;
  isHttps: boolean;
}): string {
  // Saying yes or no on this page sends the browser on to the assistant.
  const formTargets =
    path === "/oauth/authorize"
      ? [...allowedWebHosts().map((h) => `https://${h}`), "http://localhost:*", "http://127.0.0.1:*"]
      : [];
  const rules: Record<string, string[]> = {
    "default-src": ["'self'"],
    // React's development build uses eval to show server errors in the browser.
    "script-src": ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", ...(isDevelopment ? ["'unsafe-eval'"] : [])],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:", "https:"],
    "font-src": ["'self'", "data:"],
    "connect-src": ["'self'"],
    "frame-src": ["'self'", "blob:"],
    "object-src": ["'none'"],
    "base-uri": ["'none'"],
    "form-action": ["'self'", ...formTargets],
    "frame-ancestors": ["'none'"],
    ...(isHttps ? { "upgrade-insecure-requests": [] } : {}),
  };
  return Object.entries(rules)
    .map(([name, values]) => [name, ...values].join(" "))
    .join("; ");
}
