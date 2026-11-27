import type { Metadata } from "next";
import {
  Plus_Jakarta_Sans,
  JetBrains_Mono,
  Space_Grotesk,
  IBM_Plex_Mono,
  Instrument_Serif,
  Newsreader,
} from "next/font/google";
import "./globals.css";
import { DesignProvider } from "@/components/design-provider";

const jakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-jakarta",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains",
  display: "swap",
});

const spaceGrotesk = Space_Grotesk({
  subsets: ["latin"],
  variable: "--font-space",
  display: "swap",
});

const ibmPlexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-plex-mono",
  display: "swap",
});

const instrumentSerif = Instrument_Serif({
  subsets: ["latin"],
  weight: "400",
  style: ["normal", "italic"],
  variable: "--font-instrument",
  display: "swap",
});

const newsreader = Newsreader({
  subsets: ["latin"],
  style: ["normal", "italic"],
  variable: "--font-newsreader",
  display: "swap",
  adjustFontFallback: false,
});

export const metadata: Metadata = {
  title: "AegisLease — Ephemeral Database & Secret Lease Infrastructure",
  description:
    "Two-layer AES-256-GCM envelope encryption, dynamic short-lived PostgreSQL roles, and RAM-only secret injection.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const initThemeScript = `(function(){try{var p=new URLSearchParams(location.search).get('theme');var m={'1':'monochrome','2':'blueprint','3':'editorial','4':'bento'};var v=(p&&(m[p]||p))||localStorage.getItem('aegis_design_v2');if(v&&['monochrome','blueprint','editorial','bento'].indexOf(v)!==-1){document.documentElement.setAttribute('data-design',v);}}catch(e){}})();`;

  return (
    <html
      lang="en"
      data-design="monochrome"
      className={`${jakarta.variable} ${jetbrainsMono.variable} ${spaceGrotesk.variable} ${ibmPlexMono.variable} ${instrumentSerif.variable} ${newsreader.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: initThemeScript }} />
      </head>
      <body className="min-h-screen bg-canvas font-sans text-ink selection:bg-accent selection:text-accentFg">
        <DesignProvider>{children}</DesignProvider>
      </body>
    </html>
  );
}
