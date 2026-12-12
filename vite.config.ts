import { fileURLToPath, URL } from "node:url"
import tailwindcss from "@tailwindcss/vite"
import vue from "@vitejs/plugin-vue"
import vueDevTools from "vite-plugin-vue-devtools"
import { defineConfig } from "vitest/config"

const apiProxyTarget = process.env.VITE_API_PROXY_TARGET ?? "http://api:8000"

export default defineConfig({
  plugins: [process.env.VITEST ? undefined : vueDevTools(), vue(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  server: { proxy: { "/api": apiProxyTarget } },
  test: { environment: "happy-dom", include: ["src/**/*.test.ts"] },
})
