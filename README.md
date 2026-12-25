# Song Guesser

Paste a Spotify playlist or artist link and guess the songs from short clips, with friends or on your own.

- **Play with friends:** create a private room and share its link or 6-letter code. The game starts once everyone is ready, and the host can kick players from the lobby. The host picks the playlist and one of two modes:
  - **Type the title:** clips grow from 0.1s → 0.5s → 1s → 3s → 10s → 30s at your own pace. Shorter clips score more.
  - **Pick from 4:** the song plays for everyone at once and the fastest correct tap scores most. Music can play on every device, or only the host's (for playing in the same room).
- **Play on this device:** the typing game, alone or as a group around one screen.

Spotify supplies the track list; audio comes from Deezer's free 30s previews (Spotify no longer gives new apps preview clips).

## Setup

1. Create an app at https://developer.spotify.com/dashboard (any redirect URI, e.g. `http://127.0.0.1:3000`; tick "Web API").
2. `cp .env.example .env` and fill in the Client ID and Client Secret.
3. `npm install` then `npm run dev` and open http://localhost:3000

## Notes

- Only **public** playlists work. Spotify-made playlists (Today's Top Hits, Discover Weekly, …) are blocked for new API apps; copy one into your own playlist if you want to use it.
- Songs with no Deezer match are skipped automatically.
- Artist links pull tracks from up to 30 albums/singles.
- The Spotify app owner needs an active Premium subscription (required for Development Mode apps).

## How rooms work

`server/rooms/room.ts` holds all the game rules and decides every answer and score. It runs in two places:

- **Cloudflare:** each room is a Durable Object (`server/cloudflare/`). It saves its state, so a game survives restarts.
- **`npm run dev`:** rooms live in memory (`server/rooms/local.ts`) and disappear when the server restarts.

Rooms are deleted after an hour with nobody connected.

`npm test` covers the game rules. `npm run preview` runs the production build locally in Cloudflare's runtime (run `npm run build` first).

## Deploying to Cloudflare

```sh
npx wrangler login
npm run deploy
npx wrangler secret put NUXT_SPOTIFY_CLIENT_ID
npx wrangler secret put NUXT_SPOTIFY_CLIENT_SECRET
```

The secrets only need setting once. No redirect URI or user allowlist is needed, since the app only uses server-side client-credentials auth.
