import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "APEX//RUSH — 3D Racing",
  description: "Browser 3D car racing with a custom WebGL2 PBR renderer, car creator and multiplayer.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#05060a" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="bg-[#05060a] text-white antialiased">{children}</body>
    </html>
  );
}
