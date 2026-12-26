// Rebuilds server/data/hits.json, the songs behind "Hits". Run `npm run update-hits` every few months to pick up new ones.
// Takes about half an hour, mostly because of Deezer's rate limit.
import { mkdirSync, writeFileSync } from 'node:fs'
import { normalizeText, normalizeTitle } from '../shared/utils/normalize.ts'
import type { Difficulty } from '../shared/types/game.ts'
import { findOnDeezer } from './deezer.ts'
import { fetchHits } from './kworb.ts'
import { findSpanish } from './spanish.ts'

/** Spotify streams a song needs for each difficulty. */
const MIN_STREAMS: Record<Difficulty, number> = {
  easy: 2_000_000_000,
  medium: 1_000_000_000,
  hard: 750_000_000,
  impossible: 250_000_000,
}
const PARALLEL = 8
/** Sleep sounds get billions of streams too. */
const NOT_A_SONG = /\b(white|brown|pink|phase) noise\b|\brain sounds\b/i
/** What didn't make it onto the list, to check by eye. Not committed. */
const REPORT = new URL('../.data/hits-unmatched.txt', import.meta.url)
/** Spanish songs left out, to check by eye. Not committed. */
const SPANISH_REPORT = new URL('../.data/hits-spanish.txt', import.meta.url)
const OUTPUT = new URL('../server/data/hits.json', import.meta.url)

const found = (await fetchHits(Math.min(...Object.values(MIN_STREAMS)))).filter((h) => !NOT_A_SONG.test(`${h.artists[0]} ${h.title}`))
console.log(`Found ${found.length} hits. Matching them to Deezer and checking their language…`)

const candidates = found.map((hit) => ({ artist: hit.artists[0]!, title: hit.title }))
const findingSpanish = findSpanish(candidates)
findingSpanish.catch(() => {}) // reported when it's awaited below

const matches = new Array<Awaited<ReturnType<typeof findOnDeezer>>>(found.length)
let next = 0
let failed = 0
await Promise.all(
  Array.from({ length: PARALLEL }, async () => {
    while (next < found.length) {
      const i = next++
      if (i && i % 500 === 0) console.log(`${i} of ${found.length}`)
      try {
        matches[i] = await findOnDeezer(found[i]!)
      } catch (e) {
        failed++
        console.warn(`Skipped ${found[i]!.title}: ${(e as Error).message}`)
      }
    }
  }),
)

if (failed > found.length / 50) throw new Error(`Couldn’t look up ${failed} songs. Try again later.`)

const spanish = await findingSpanish

const counts: Record<Difficulty, number> = { easy: 0, medium: 0, hard: 0, impossible: 0 }
const songs: [number, string, string, string][] = []
const unmatched: string[] = []
const leftOut: string[] = []
const seen = new Set<string | number>()
for (const [i, hit] of found.entries()) {
  if (spanish.has(candidates[i]!)) {
    leftOut.push(`${hit.artists[0]} - ${hit.title}`)
    continue
  }
  const track = matches[i]
  if (!track) {
    unmatched.push(`${hit.artists[0]} - ${hit.title}`)
    continue
  }
  // The game treats versions of a song as the same one, so list only the biggest
  const song = `${normalizeText(track.artist.name)}|${normalizeTitle(track.title)}`
  if (seen.has(song) || seen.has(track.id)) continue
  seen.add(song).add(track.id)
  songs.push([track.id, track.title.trim(), track.artist.name.trim(), track.album?.md5_image ?? ''])
  for (const [difficulty, min] of Object.entries(MIN_STREAMS)) if (hit.streams >= min) counts[difficulty as Difficulty]++
}

for (const [file, text] of [
  [REPORT, unmatched.join('\n') + '\n'],
  [SPANISH_REPORT, leftOut.join('\n') + '\n'],
  [OUTPUT, `{"counts":${JSON.stringify(counts)},"songs":[\n${songs.map((s) => JSON.stringify(s)).join(',\n')}\n]}\n`],
] as const) {
  mkdirSync(new URL('.', file), { recursive: true })
  writeFileSync(file, text)
}
console.log(`Saved ${songs.length} songs:`, counts)
console.log(`${unmatched.length} had no match on Deezer; see .data/hits-unmatched.txt`)
console.log(`${leftOut.length} were left out for being in Spanish; see .data/hits-spanish.txt`)
