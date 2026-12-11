import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // pdfkit reads its font metric files from disk at runtime; keep it out of the bundle.
  serverExternalPackages: ["pdfkit"],
  // Library > Sources takes resume PDFs up to 5 MB (the action checks the size too).
  experimental: { serverActions: { bodySizeLimit: "6mb" } },
};

export default nextConfig;
