import type { NextConfig } from "next"

const nextConfig: NextConfig = {
  allowedDevOrigins: ["air.local", "0.0.0.0"],
  async redirects() {
    // The app's places follow the seven concepts (Pays, Spending, Bills, Goals): keep old
    // links, bookmarks and notifications working. The query string carries over.
    return [
      { source: "/plan", destination: "/pays/split", permanent: true },
      { source: "/plan/allocations", destination: "/pays/history", permanent: true },
      { source: "/plan/budgets", destination: "/spending", permanent: true },
      { source: "/recurring", destination: "/bills", permanent: true },
      { source: "/budget", destination: "/spending", permanent: true },
      { source: "/money", destination: "/spending", permanent: true },
      { source: "/statement", destination: "/spending", permanent: true },
      { source: "/transactions", destination: "/spending/transactions", permanent: true },
      { source: "/review", destination: "/spending/review", permanent: true },
      { source: "/one-offs", destination: "/bills/one-offs", permanent: true },
      { source: "/income", destination: "/pays/income", permanent: true },
      { source: "/net-worth", destination: "/goals/net-worth", permanent: true },
    ]
  },
  async headers() {
    return [
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
        ],
      },
    ]
  },
}

export default nextConfig
