import { fileURLToPath } from 'node:url'

export default defineNuxtConfig({
  compatibilityDate: '2026-11-01',
  devtools: { enabled: true },
  runtimeConfig: {
    // Filled from NUXT_SPOTIFY_CLIENT_ID / NUXT_SPOTIFY_CLIENT_SECRET in .env
    spotifyClientId: '',
    spotifyClientSecret: '',
  },
  app: {
    head: {
      title: 'Song Guesser',
      meta: [{ name: 'viewport', content: 'width=device-width, initial-scale=1' }],
    },
  },
  css: ['~/assets/main.css'],
  // The game screens rely on Web Audio + in-memory state, so render them client-side only (/solo reads saved settings, /daily saved progress)
  routeRules: { '/solo': { ssr: false }, '/play': { ssr: false }, '/daily': { ssr: false }, '/room/**': { ssr: false } },
  nitro: { experimental: { websocket: true } },
  // `nuxt build` targets Cloudflare Workers (see wrangler.jsonc). `nuxt dev` runs on Node with in-memory rooms.
  $production: {
    nitro: {
      preset: 'cloudflare_module',
      entry: fileURLToPath(new URL('./server/cloudflare/entry.ts', import.meta.url)),
      cloudflare: { deployConfig: true },
    },
  },
})
