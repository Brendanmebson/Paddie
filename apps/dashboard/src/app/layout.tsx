import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { cookies } from "next/headers";
import type { ReactNode } from "react";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });

export const metadata: Metadata = {
  title: { default: "PADDIE", template: "%s · PADDIE" },
  description: "Self-hosted analytics for every project you own.",
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Reading the cookie on the server applies the theme without an inline script.
  const theme = (await cookies()).get("paddie-theme")?.value;
  return (
    <html lang="en" className={inter.variable} data-theme={theme === "light" || theme === "dark" ? theme : undefined}>
      <body>{children}</body>
    </html>
  );
}
