import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Untuk .exe: satu folder mandiri (.next/standalone) yang dijalankan Electron.
  output: "standalone",
  // Server action default cuma 1 MB → upload file akan gagal tanpa ini.
  experimental: {
    serverActions: { bodySizeLimit: "10mb" },
  },
};

export default nextConfig;
