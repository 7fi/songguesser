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
  // The game screen relies on Web Audio + in-memory state, so render it client-side only
  routeRules: { '/play': { ssr: false } },
})
