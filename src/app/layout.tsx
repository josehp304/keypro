import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "keypro — AI video editor",
  description: "Edit Reels, Shorts and YouTube videos with AI.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
