import { fileURLToPath, URL } from 'node:url'
import { mkdirSync, readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// Keep Vite/esbuild temporary files inside the gitignored .tmp/ directory (Windows SafeNet setups
// can deny deleting transform files from the system Temp directory).
const tempDir = fileURLToPath(new URL('./.tmp/vite', import.meta.url))
mkdirSync(tempDir, { recursive: true })
process.env.TEMP = tempDir
process.env.TMP = tempDir
if (process.platform !== 'win32') process.env.TMPDIR = tempDir

const packageInfo = JSON.parse(
  readFileSync(fileURLToPath(new URL('./package.json', import.meta.url)), 'utf8'),
) as { version: string }
const buildTime = new Date().toISOString()

export default defineConfig({
  root: 'web',
  plugins: [vue()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./web', import.meta.url)),
      '@shared': fileURLToPath(new URL('./shared', import.meta.url)),
    },
  },
  define: {
    __APP_VERSION__: JSON.stringify(packageInfo.version),
    __BUILD_TIME__: JSON.stringify(buildTime),
  },
  build: { outDir: '../dist/public', emptyOutDir: true, chunkSizeWarningLimit: 1200 },
})
