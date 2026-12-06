import { defineConfig } from "vite";

// Relative base so the same build works on GitHub Pages (/director-jobs/) and inside the Android app.
// APK_RUN is the GitHub Actions run number of the APK build (releases are tagged v1.0.<run>).
export default defineConfig({
  base: "./",
  build: { target: ["es2022", "chrome100"], outDir: "dist" },
  define: { __APP_RUN__: JSON.stringify(Number(process.env.APK_RUN || 0)) },
});
