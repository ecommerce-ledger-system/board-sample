import type { Metadata } from "next";
import { Archivo_Black, IBM_Plex_Sans_KR, Space_Mono } from "next/font/google";
import "./globals.css";

const plexKr = IBM_Plex_Sans_KR({
  variable: "--font-plex-kr",
  weight: ["400", "600", "700"],
  subsets: ["latin"],
});

const archivo = Archivo_Black({
  variable: "--font-archivo",
  weight: "400",
  subsets: ["latin"],
});

const spaceMono = Space_Mono({
  variable: "--font-space-mono",
  weight: ["400", "700"],
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Ledger Board · 복식부기 원장 데모",
  description: "회원·주문·주문 이력과 복식부기 원장, 시산표·재무제표까지 브라우저에서 바로 써 보는 칸반 보드 데모",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ko" className={`${plexKr.variable} ${archivo.variable} ${spaceMono.variable} h-full antialiased`}>
      <body className="min-h-full font-sans">{children}</body>
    </html>
  );
}
