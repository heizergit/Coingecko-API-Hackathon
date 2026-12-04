import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: { remotePatterns: [{ protocol: "https", hostname: "coin-images.coingecko.com" }] },
  // The live record is read from disk at request time; ship it with every server route.
  outputFileTracingIncludes: { "/*": ["./data/live/**/*"], "/**/*": ["./data/live/**/*"] },
};

export default nextConfig;
