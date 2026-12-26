# Song Guesser

Guess songs from short clips, with friends or on your own. Play the built-in hits, or paste a Spotify playlist or artist link.

- **Play with friends:** create a private room and share its link or 6-letter code. The game starts once everyone is ready, and the host can kick players from the lobby. The host picks the songs and one of two modes:
  - **Type the title:** clips grow from 0.1s → 0.5s → 1s → 3s → 10s → 30s at your own pace. Shorter clips score more.
  - **Pick from 4:** the song plays for everyone at once and the fastest correct tap scores most.
- **Playing in the same room:** in either mode, the host can have music play only on their device while everyone answers on their own. Typing then works like "Pick from 4": the song plays for everyone at once and the fastest correct guess scores most, though a wrong guess only costs time.
- **Hits:** no link needed. Pick a difficulty: Easy (songs with over 2 billion Spotify streams), Medium (1 billion), Hard (750 million) or Impossible (250 million). Each level includes the ones before it. Most Spanish songs are left out, except those that caught on with English speakers too, like Despacito. No game has more than two songs by the same artist. On one device, a game is five random songs, and your high score on each difficulty is saved in your browser.
- **Everyone adds songs:** instead of a playlist, each player secretly adds a few songs in the lobby. Works with both modes above, in one of two ways:
  - **On everyone's device:** whoever added a song sits it out while the others guess.
  - **On the host's device only:** add songs from your phones, then guess together on one screen for a shared score. It shows who added each song, so they know to stay quiet.
- **Daily challenge:** five hits, the same for everyone that day, guessed by typing the title. Each has fewer streams than the last: one from each difficulty, with Impossible split in two. You get one go, changing at your own midnight, and progress is saved in your browser, along with your streak of days finished. You can share your result without giving the songs away.
- **Play on this device:** the typing game, alone or as a group around one screen.

For playlist and artist links, Spotify supplies the track list; audio comes from Deezer's free 30s previews (Spotify no longer gives new apps preview clips).

## Setup

1. Create an app at https://developer.spotify.com/dashboard (any redirect URI, e.g. `http://127.0.0.1:3000`; tick "Web API").
2. `cp .env.example .env` and fill in the Client ID and Client Secret.
3. `npm install` then `npm run dev` and open http://localhost:3000

The Spotify app is only for playlist and artist links; skip steps 1 and 2 if you don't need those.

## Notes

- The hits come from `server/data/hits.json`, so playing them never touches Spotify. `npm run update-hits` rebuilds that file from [Kworb](https://kworb.net/spotify/songs.html)'s stream counts, with each song matched to Deezer. It takes about half an hour; run it every few months to pick up new hits. Songs without a sure match are left out and listed in `.data/hits-unmatched.txt`.
- `scripts/spanish.ts` leaves out Spanish songs, using lyrics from [LRCLIB](https://lrclib.net) to tell the language. A Spanish song stays if it reached the top 25 of Spotify's weekly chart in the UK or Australia, or is on the short `CROSSOVERS` list in that file; add to that list to keep more. What was left out is listed in `.data/hits-spanish.txt`.
- Songs that players add come from Deezer's free search, so that mode never touches Spotify. Guesses search all of Deezer too, and the wrong options in "Pick from 4" are similar songs from outside the game; otherwise they would give away what people added.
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
