import type { MetadataRoute } from "next"

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Cascadale",
    short_name: "Cascadale",
    description: "Personal finance analysis",
    id: "/",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#f6f5f0",
    theme_color: "#f6f5f0",
    icons: [
      { src: "/icons/192", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/512", sizes: "512x512", type: "image/png", purpose: "any" },
      {
        src: "/icons/maskable-512",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
    shortcuts: [
      { name: "This pay", url: "/pays" },
      { name: "Spending", url: "/spending" },
      { name: "Bills", url: "/bills" },
      { name: "Goals", url: "/goals" },
      { name: "Shopping list", url: "/shopping" },
    ],
  }
}
