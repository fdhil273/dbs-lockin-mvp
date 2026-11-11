import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Server action default cuma 1 MB → upload file akan gagal tanpa ini.
  experimental: {
    serverActions: { bodySizeLimit: "10mb" },
  },
};

export default nextConfig;
