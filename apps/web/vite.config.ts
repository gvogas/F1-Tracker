import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // The app calls /api on its own origin; set VITE_API_URL when the API is hosted elsewhere.
  server: { proxy: { "/api": "http://localhost:3000" } },
});
