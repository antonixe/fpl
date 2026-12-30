import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Dev: `npm run dev` (port 5173) proxies /api to the FastAPI server on 8000.
// Prod: `npm run build` → dist/, served by FastAPI itself (run.bat) or as its own service on Vercel (vercel.json).
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: { '/api': 'http://127.0.0.1:8000' },
  },
})
