import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  experimental: { agentUpgrade: false }
};

export default nextConfig;
