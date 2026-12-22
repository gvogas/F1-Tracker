import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const proxy = { "/api": process.env["API_PROXY"] ?? "http://localhost:3000" };

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // The app calls /api on its own origin; set VITE_API_URL when the API is hosted elsewhere.
  server: { proxy },
  preview: { proxy },
});
