# Song Guesser

Paste a Spotify playlist or artist link and guess songs from clips of 0.1s → 0.5s → 1s → 3s → 10s → 30s.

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

## Deploying

Set `NUXT_SPOTIFY_CLIENT_ID` and `NUXT_SPOTIFY_CLIENT_SECRET` in your host's environment settings. No redirect URI or user allowlist is needed, since the app only uses server-side client-credentials auth.
