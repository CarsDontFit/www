import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { pdsPlugin } from 'pnpm-dep-source/vite'

export default defineConfig({
  plugins: [react(), pdsPlugin()],

  server: {
    port: 5592,  // md5('cdf-www') into 3000–8999; the Worker (`wrangler dev`) is +1
    host: true,
    allowedHosts: true,  // trusted-tailnet dev server, reached by MagicDNS name
  },
})
