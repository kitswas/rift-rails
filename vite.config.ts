import { defineConfig, configDefaults } from "vitest/config";

export default defineConfig({
  // Relative URLs so the build works inside an itch.io iframe mounted under an arbitrary path.
  base: "./",
  build: {
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      input: {
        main: "index.html",
        "artwork-browser": "artwork-browser.html",
      },
    },
  },
  server: {
    host: "127.0.0.1",
    port: 8000,
  },
  preview: {
    host: "127.0.0.1",
    port: 8000,
  },
  test: {
    environment: "jsdom",
    pool: "vmThreads",
    setupFiles: ["./tests/setup.ts"],
    include: ["tests/**/*.test.ts"],
    exclude: [...configDefaults.exclude, "tests/e2e/**", "node_modules/**"],
  },
});
