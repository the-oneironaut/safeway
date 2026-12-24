import { execSync } from 'node:child_process'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
const run = (c: string) => { try { return execSync(c, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() } catch { return 'dev' } }
export default defineConfig({
  define: { __VERSION__: JSON.stringify(run('git rev-parse --short HEAD')) },
  plugins: [react()], build: { target: 'es2022', chunkSizeWarningLimit: 1200 } })
