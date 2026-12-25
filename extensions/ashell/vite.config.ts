import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'

// Pin the exact phone script served by this build, including its line endings.
const script = readFileSync(new URL('./src/teleboom.py', import.meta.url))
export default defineConfig({
  define: {
    'import.meta.env.PHONE_SCRIPT_SHA256': JSON.stringify(
      createHash('sha256').update(script).digest('hex'),
    ),
  },
})
