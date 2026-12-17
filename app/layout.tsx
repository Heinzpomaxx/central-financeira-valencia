import "./globals.css";
import type { Metadata, Viewport } from "next";

export const metadata: Metadata = {
  title: { default: "Central Financeira · Transportadora Valência", template: "%s · Central Financeira" },
  description: "Controle de contas a pagar da Transportadora Valência",
  manifest: "/manifest.webmanifest",
};
export const viewport: Viewport = { themeColor: "#1A3272", width: "device-width", initialScale: 1 };

const scriptTema = `try{var t=localStorage.getItem('tema');if(t==='escuro'||(!t&&matchMedia('(prefers-color-scheme: dark)').matches))document.documentElement.classList.add('dark')}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: scriptTema }} /></head>
      <body>{children}</body>
    </html>
  );
}
