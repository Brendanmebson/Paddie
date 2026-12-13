import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@paddie/shared"],
  devIndicators: false,
};

export default config;
