import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The fonts for quote PDFs are opened by name, which the build cannot see.
  outputFileTracingIncludes: {
    "/quotes/*/pdf": ["./src/lib/quotes/fonts/*.ttf"],
    "/q/*/pdf": ["./src/lib/quotes/fonts/*.ttf"],
  },
  poweredByHeader: false,

  // The content security policy is set per request, in src/proxy.ts.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Strict-Transport-Security", value: "max-age=63072000" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
          },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      // These addresses let in whoever has them, so they are never passed on to
      // the site a link on the page goes to.
      ...["/q/:path*", "/join/:path*", "/unsubscribe/:path*", "/auth/:path*"].map((source) => ({
        source,
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      })),
      // Not pages, so the proxy does not see them. Our own pages may show the PDFs in a frame.
      ...["/api/:path*", "/t/:path*"].map((source) => ({
        source,
        headers: [{ key: "Content-Security-Policy", value: "frame-ancestors 'self'" }],
      })),
    ];
  },

  async redirects() {
    // The first tab. Settings has no page of its own.
    return [{ source: "/settings", destination: "/settings/profile", permanent: false }];
  },

  async rewrites() {
    return [
      // OAuth 2.1 + MCP discovery metadata. Folders starting with a dot are
      // awkward in App Router, so we serve them from /well-known and rewrite.
      {
        source: "/.well-known/oauth-protected-resource",
        destination: "/well-known/oauth-protected-resource",
      },
      // Where RFC 9728 puts it for a resource that has a path: ours is /mcp.
      {
        source: "/.well-known/oauth-protected-resource/mcp",
        destination: "/well-known/oauth-protected-resource",
      },
      {
        source: "/.well-known/oauth-authorization-server",
        destination: "/well-known/oauth-authorization-server",
      },
    ];
  },
};

export default nextConfig;
