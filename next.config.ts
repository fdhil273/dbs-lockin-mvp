import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Untuk .exe: satu folder mandiri (.next/standalone) yang dijalankan Electron.
  output: "standalone",
  // Server action default cuma 1 MB → upload file akan gagal tanpa ini.
  experimental: {
    serverActions: { bodySizeLimit: "10mb" },
  },
};

// Header keamanan dasar. CSP longgar untuk script inline karena Next menyisipkan
// bootstrap inline; frame & sniff tetap ditutup.
const headers = async () => [
  {
    source: "/:path*",
    headers: [
      { key: "X-Frame-Options", value: "DENY" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Permissions-Policy", value: "geolocation=(), payment=()" },
    ],
  },
  {
    source: "/api/file/:path*",
    headers: [
      { key: "X-Frame-Options", value: "SAMEORIGIN" },
      {
        key: "Content-Security-Policy",
        value: "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; sandbox",
      },
    ],
  },
];

nextConfig.headers = headers;
export default nextConfig;
