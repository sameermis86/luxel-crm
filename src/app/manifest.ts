import type { MetadataRoute } from "next";

/** Lets the team add Luxel CRM to the iPhone home screen (needed for alerts on iOS). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Luxel CRM",
    short_name: "Luxel",
    description: "Luxel Decor & Flowers operations",
    start_url: "/follow-ups",
    display: "standalone",
    background_color: "#F5F3EE",
    theme_color: "#F5F3EE",
    icons: [
      { src: "/icon.png", sizes: "192x192", type: "image/png" },
      { src: "/apple-icon.png", sizes: "180x180", type: "image/png" },
    ],
  };
}
