/**
 * The CRM's own address, for links in emails and redirects from other
 * services. Set APP_URL in production; on Vercel it falls back to the
 * project's production domain.
 */
export function appUrl(path = ""): string {
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const base =
    process.env.APP_URL || (vercel ? `https://${vercel}` : `http://localhost:${process.env.PORT ?? 3000}`);
  return base.replace(/\/+$/, "") + path;
}
