import type { NextConfig } from "next";

const API_URL = process.env.API_URL ?? "http://localhost:4000";

const nextConfig: NextConfig = {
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
