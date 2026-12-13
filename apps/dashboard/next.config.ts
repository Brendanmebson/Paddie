import type { NextConfig } from "next";

// One .env for the whole repo, at its root. Absent in CI, where nothing in it is required.
try {
  process.loadEnvFile(new URL("../../.env", import.meta.url));
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}

const config: NextConfig = {
  transpilePackages: ["@paddie/shared"],
  devIndicators: false,
};

export default config;
