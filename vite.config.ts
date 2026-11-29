import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// https://vite.dev/config/
export default defineConfig(({ command, isPreview, mode }) => {
  // `vite build --mode android` builds for the Capacitor app: served from the APK's root, no service worker
  const android = mode === 'android'
  // GitHub Pages serves the site from /pokemon-assistant/ (vite preview mirrors it); dev stays at the root
  const base = android ? '/' : command === 'build' || isPreview ? '/pokemon-assistant/' : '/'
  return {
    base,
    plugins: [
      react(),
      VitePWA({
        disable: android,
        registerType: 'autoUpdate',
        includeAssets: ['icons/apple-touch-icon.png', 'icons/favicon-48.png'],
        manifest: {
          name: 'PokéPlanner',
          short_name: 'PokéPlanner',
          description: 'Team builder, planner, and matchup trainer for every gen plus Renegade Platinum and Unbound',
          theme_color: '#0f172a',
          background_color: '#0f172a',
          display: 'standalone',
          start_url: base,
          scope: base,
          icons: [
            { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
            { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        },
        workbox: {
          // the game data chunks (learnsets, usage stats) are large; cache them all for offline use
          globPatterns: ['**/*.{js,css,html,png,svg,json}'],
          // ...except the TCG's full card text (one chunk per set, ~14 MB in all): those cache as you open them
          globIgnores: ['**/tcg-cards/**'],
          maximumFileSizeToCacheInBytes: 20 * 1024 * 1024,
          navigateFallback: `${base}index.html`,
          runtimeCaching: [
            {
              // Showdown sprites: cache as they're seen so teams still show offline
              urlPattern: /^https:\/\/play\.pokemonshowdown\.com\/sprites\//,
              handler: 'CacheFirst',
              options: { cacheName: 'sprites', expiration: { maxEntries: 2000, maxAgeSeconds: 60 * 60 * 24 * 90 } },
            },
            {
              // TCG card text for each set, fetched the first time a card from that set is opened
              urlPattern: /\/assets\/tcg-cards\//,
              handler: 'CacheFirst',
              options: { cacheName: 'tcg-cards', expiration: { maxEntries: 400 } },
            },
            {
              // TCGdex card scans. Images load cross-origin without CORS, so the cache can't tell a scan from an
              // error page (both are "opaque"); refreshing in the background replaces any error it kept, such as
              // the 503s from TCGdex's outage, once the server is back.
              urlPattern: /^https:\/\/assets\.tcgdex\.net\//,
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'tcg-images',
                expiration: { maxEntries: 3000, maxAgeSeconds: 60 * 60 * 24 * 90 },
                cacheableResponse: { statuses: [0, 200] },
              },
            },
            {
              // Limitless's copies of the scans, the backup (see limitlessImage); its files never change
              urlPattern: /^https:\/\/limitlesstcg\.nyc3\.cdn\.digitaloceanspaces\.com\/tpci\//,
              handler: 'CacheFirst',
              options: {
                cacheName: 'tcg-images-backup',
                expiration: { maxEntries: 3000, maxAgeSeconds: 60 * 60 * 24 * 90 },
                cacheableResponse: { statuses: [0, 200] },
              },
            },
          ],
        },
      }),
    ],
    // the battle simulation workers import the sim and its data in chunks, which needs module workers
    worker: { format: 'es' as const },
    build: {
      rollupOptions: {
        output: {
          // the TCG's per-set card files get their own folder, so the service worker can leave them out of precaching
          chunkFileNames: (chunk) =>
            chunk.facadeModuleId?.replace(/\\/g, '/').includes('/data-src/tcg/cards/') ? 'assets/tcg-cards/[name]-[hash].js' : 'assets/[name]-[hash].js',
        },
      },
    },
    // Showdown's battle save/restore (cloning for the advisor) writes references by class name
    // ("[Pokemon:p1a]"); minified class names ("[n:p1a]") don't restore, so keep them
    esbuild: { keepNames: true },
    server: {
      // raw romhack docs live here; spreadsheets open in Excel are locked and crash the watcher
      watch: { ignored: ['**/Documentation/**', '**/android/**'] },
    },
  }
})
