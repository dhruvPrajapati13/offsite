import type { NextConfig } from "next";

const API_URL = process.env.API_URL ?? "http://localhost:4000";

const isDev = process.env.NODE_ENV === "development";
/** Everything the app loads comes from itself. Next writes inline scripts and styles, so those stay allowed. */
const CSP = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "font-src 'self' data:",
  `connect-src 'self'${isDev ? " ws:" : ""}`,
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join("; ");

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [
      {
        // The API sends its own through the /api proxy.
        source: "/((?!api/).*)",
        headers: [
          { key: "Content-Security-Policy", value: CSP },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(self)" },
        ],
      },
    ];
  },
  // Finance and Settings open on their first section. Redirecting from a page instead runs after it has rendered, and
  // pulls back anyone who has already picked another section.
  async redirects() {
    return [
      { source: "/c/:companyId/finance", destination: "/c/:companyId/finance/parties", permanent: false },
      { source: "/c/:companyId/settings", destination: "/c/:companyId/settings/company", permanent: false },
    ];
  },
  // The browser tests build into their own folder, so they never disturb a running dev server.
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  // The browser talks only to this app; /api/* is proxied to the NestJS API,
  // so auth cookies stay first-party and no CORS is needed.
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${API_URL}/:path*` }];
  },
  transpilePackages: ["@offsite/shared"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
