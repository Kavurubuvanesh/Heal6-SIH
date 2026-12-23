import fs from 'node:fs'
import path from 'node:path'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

const ORT_DIST_DIR = path.resolve(process.cwd(), 'node_modules/onnxruntime-web/dist')
const ORT_WASM_PATTERN = /^ort-wasm-simd-threaded\.(wasm|mjs)$/

/**
 * Serves ONNX Runtime Web WASM/MJS binaries at /ort-wasm/ in dev AND copies
 * them into dist/ort-wasm/ on production builds so lazy offline Edge AI works
 * without loading 143 MB on initial page visit.
 */
function ortWasmAssetsPlugin() {
  return {
    name: 'heal6-ort-wasm-assets',
    configureServer(server) {
      server.middlewares.use('/ort-wasm', (req, res, next) => {
        const rawName = (req.url || '').split('?')[0].replace(/^\/+/, '')
        if (!rawName || !ORT_WASM_PATTERN.test(rawName)) {
          return next()
        }
        const filePath = path.join(ORT_DIST_DIR, rawName)
        if (!fs.existsSync(filePath)) {
          return next()
        }
        res.setHeader(
          'Content-Type',
          rawName.endsWith('.wasm') ? 'application/wasm' : 'application/javascript; charset=utf-8'
        )
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
        fs.createReadStream(filePath).pipe(res)
      })
    },
    closeBundle() {
      // Omit heavy unquantized .onnx weights from static web dist by default (host via CDN/VITE_EDGE_MODELS_BASE_URL)
      if (process.env.VITE_BUNDLE_EDGE_MODELS !== 'true') {
        const distModelsDir = path.resolve(process.cwd(), 'dist/models')
        if (fs.existsSync(distModelsDir)) {
          fs.rmSync(distModelsDir, { recursive: true, force: true })
        }
      }
      if (!fs.existsSync(ORT_DIST_DIR)) return
      const outDir = path.resolve(process.cwd(), 'dist/ort-wasm')
      fs.mkdirSync(outDir, { recursive: true })
      for (const file of fs.readdirSync(ORT_DIST_DIR)) {
        if (ORT_WASM_PATTERN.test(file)) {
          fs.copyFileSync(path.join(ORT_DIST_DIR, file), path.join(outDir, file))
        }
      }
      // Deduplicate: Vite may emit a hashed copy inside dist/assets/ while wasmPaths loads from /ort-wasm/
      const distAssetsDir = path.resolve(process.cwd(), 'dist/assets')
      if (fs.existsSync(distAssetsDir)) {
        for (const assetFile of fs.readdirSync(distAssetsDir)) {
          if (/^ort-wasm-simd-threaded.*\.wasm$/i.test(assetFile)) {
            fs.rmSync(path.join(distAssetsDir, assetFile), { force: true })
          }
        }
      }
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), ortWasmAssetsPlugin()],
  server: {
    port: 5174,
    host: '0.0.0.0',
    // COOP/COEP headers enable ONNX Runtime Web SharedArrayBuffer (multi-threaded WASM)
    // while 'credentialless' allows cross-origin fonts without blocking.
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'credentialless',
    },
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
        rewrite: (p) => p,
      },
      '/health': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
      },
    },
  },
  optimizeDeps: {
    exclude: ['onnxruntime-web', 'onnxruntime-web/wasm'],
  },
})
