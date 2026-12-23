import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Dev: the UI runs on :5173 and forwards /api to the FastAPI server (default :8010,
// override with SEMCLF_API_URL). Prod (Docker): FastAPI serves the built files itself.
const apiUrl = process.env.SEMCLF_API_URL ?? 'http://127.0.0.1:8010'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      '/api': apiUrl,
    },
  },
})
