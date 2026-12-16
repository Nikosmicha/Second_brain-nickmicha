import type { Metadata, Viewport } from "next";
import { Commissioner } from "next/font/google";
import "./globals.css";
import { APP_NAME } from "@/lib/brand";
import { ServiceWorkerRegister } from "@/components/sw-register";

const commissioner = Commissioner({
  subsets: ["greek", "latin"],
  variable: "--font-commissioner",
  display: "swap",
});

export const metadata: Metadata = {
  title: { default: `${APP_NAME}: το οικονομικό ταμπλό της επιχείρησής σου`, template: `%s | ${APP_NAME}` },
  description: "Κέρδος, ΦΠΑ, φόροι και ταμείο της επιχείρησής σου, ζωντανά, στο κινητό.",
  applicationName: APP_NAME,
  appleWebApp: { capable: true, title: APP_NAME, statusBarStyle: "default" },
  formatDetection: { telephone: false },
  icons: { icon: "/icons/icon-192.png", apple: "/icons/apple-touch-icon.png" },
};

export const viewport: Viewport = {
  themeColor: "#1e6b4e",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="el" className={commissioner.variable}>
      <body className="min-h-dvh antialiased">
        {children}
        <ServiceWorkerRegister />
      </body>
    </html>
  );
}
