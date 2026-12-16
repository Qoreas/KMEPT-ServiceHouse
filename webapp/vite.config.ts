import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// https://vite.dev/config/
export default defineConfig({
  // The optional devtools dock can cover controls on narrow screens.
  devtools: false,
  plugins: [react()],
  server: {
    host: "localhost",
    proxy: {
      "/trpc": "http://127.0.0.1:3000",
      "/api": "http://127.0.0.1:3000",
    },
  },
});
