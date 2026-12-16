import type { MetadataRoute } from "next";
import { APP_NAME, APP_TAGLINE } from "@/lib/brand";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/app",
    name: `${APP_NAME}: ${APP_TAGLINE}`,
    short_name: APP_NAME,
    description: "Κέρδος, ΦΠΑ, φόροι και ταμείο της επιχείρησής σου, ζωντανά, στο κινητό.",
    lang: "el",
    start_url: "/app",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#f3f6f2",
    theme_color: "#1e6b4e",
    categories: ["finance", "business", "productivity"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [{ name: "Φωτογραφία παραστατικού", url: "/app", description: "Άνοιγμα της εφαρμογής" }],
  };
}
