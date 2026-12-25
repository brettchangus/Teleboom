import { defineConfig } from 'vite'

// Vite's defaults, except Chromium 87 for LG TVs from 2022.
export default defineConfig({
  build: { target: ['chrome87', 'edge107', 'firefox104', 'safari16'] },
})
