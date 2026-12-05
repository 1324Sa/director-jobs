import { defineConfig } from "vite";

// Relative base so the same build works on GitHub Pages (/director-jobs/) and inside the Android app.
export default defineConfig({
  base: "./",
  build: { target: ["es2022", "chrome100"], outDir: "dist" },
});
