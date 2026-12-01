import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // pdfkit reads its font metric files from disk at runtime; keep it out of the bundle.
  serverExternalPackages: ["pdfkit"],
};

export default nextConfig;
