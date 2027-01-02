import "./globals.css";
import type { ReactNode } from "react";
import { BUSINESS } from "@/lib/business";

export const metadata = { title: BUSINESS };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
