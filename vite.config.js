import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import basicSsl from '@vitejs/plugin-basic-ssl'

// Cross-origin isolation lets the background-removal model use every CPU core (much faster).
// "credentialless" keeps cross-origin images (Supabase storage, Google Fonts) working;
// browsers that don't support it just ignore it and run single-threaded.
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
}

// `npm run dev:phone` serves over HTTPS on your network: phone browsers
// only allow live camera access on secure (https) pages.
export default defineConfig(({ mode }) => ({
  plugins: [react(), ...(mode === 'phone' ? [basicSsl()] : [])],
  server: { headers: isolation, ...(mode === 'phone' ? { host: true } : {}) },
  preview: { headers: isolation },
}))
