import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: './', // läuft unter jedem GitHub-Pages-Pfad
  plugins: [
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'Mika',
        short_name: 'Mika',
        start_url: './',
        scope: './',
        display: 'standalone',
        background_color: '#0f1115',
        theme_color: '#0f1115',
        lang: 'en',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
        ],
      },
      workbox: { importScripts: ['push-sw.js'], globPatterns: ['**/*.{js,css,html,png,svg}'], globIgnores: ['**/tts-engine*', '**/tts-*.js', '**/kitten-*.js'], navigateFallbackDenylist: [/vapid\.html/, /tts\.html/, /spike\.html/, /kitten\.html/], maximumFileSizeToCacheInBytes: 3_000_000, runtimeCaching: [{ urlPattern: /^https:\/\/cdn\.jsdelivr\.net\//, handler: 'CacheFirst', options: { cacheName: 'ai-voice-runtime', expiration: { maxEntries: 8 }, cacheableResponse: { statuses: [200] } } }, { urlPattern: /\.wasm$/, handler: 'CacheFirst', options: { cacheName: 'ai-voice-wasm', expiration: { maxEntries: 4 } } }] },
    }),
  ],
  build: { chunkSizeWarningLimit: 900, target: 'es2022', rollupOptions: { input: { main: 'index.html', spike: 'spike.html', tts: 'tts.html', kitten: 'kitten.html' }, output: { manualChunks(id: string) { if (id.includes('kokoro-js') || id.includes('@huggingface') || id.includes('onnxruntime') || id.includes('phonemizer')) return 'tts-engine'; } } } },
  test: { include: ['test/**/*.test.ts'], environment: 'node' },
});
