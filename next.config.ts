import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // D:\my_code has its own package-lock.json — pin the project root to this folder.
  turbopack: { root: process.cwd() },
  // Native binaries and the Remotion renderer must not be bundled by Next.
  serverExternalPackages: [
    "ffmpeg-static",
    "ffprobe-static",
    "@remotion/renderer",
    "@remotion/bundler",
    "onnxruntime-node",
  ],
  async headers() {
    return [{ source: "/fonts/:path*", headers: [{ key: "Access-Control-Allow-Origin", value: "*" }] }];
  },
};

export default nextConfig;
