import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
  ],
  server: {
    port: 5173,
    host: '0.0.0.0',
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return
          if (
            id.includes('/react/') ||
            id.includes('\\react\\') ||
            id.includes('/react-dom/') ||
            id.includes('\\react-dom\\') ||
            id.includes('/scheduler/') ||
            id.includes('\\scheduler\\')
          ) {
            return 'vendor-react'
          }
          if (id.includes('/three/') || id.includes('\\three\\')) {
            return 'vendor-three'
          }
          if (id.includes('/framer-motion/') || id.includes('\\framer-motion\\')) {
            return 'vendor-motion'
          }
          if (
            id.includes('/lucide-react/') ||
            id.includes('\\lucide-react\\') ||
            id.includes('/clsx/') ||
            id.includes('\\clsx\\') ||
            id.includes('/tailwind-merge/') ||
            id.includes('\\tailwind-merge\\')
          ) {
            return 'vendor-icons'
          }
        }
      }
    },
    chunkSizeWarningLimit: 550
  }
})
