import type { Difficulty, Track } from '../types/game'
import { POINTS } from './scoring'

/** Each level includes the ones before it. How big a hit has to be for each is set in `scripts/update-hits.ts`. */
export const DIFFICULTIES: { value: Difficulty; label: string; hint: string }[] = [
  { value: 'easy', label: 'Easy', hint: 'The very biggest hits.' },
  { value: 'medium', label: 'Medium', hint: 'Big hits most people have heard.' },
  { value: 'hard', label: 'Hard', hint: 'Adds plenty of songs you’ll have forgotten the name of.' },
  { value: 'impossible', label: 'Impossible', hint: 'Mostly lesser-known hits, from all over the world.' },
]

export function isDifficulty(v: unknown): v is Difficulty {
  return DIFFICULTIES.some((d) => d.value === v)
}

/** Songs in a game of hits on one device. Rooms choose their own number. */
export const HITS_SONGS = 5
export const MAX_HITS_SCORE = HITS_SONGS * POINTS[0]!

/** The biggest stars have dozens of hits each, so no game gets more than this from one of them. */
export const HITS_PER_ARTIST = 2

/** Move an artist's songs beyond the first `max` to the end, otherwise keeping the order. */
export function limitPerArtist(tracks: Track[], max = HITS_PER_ARTIST): Track[] {
  const counts = new Map<string, number>()
  const first: Track[] = []
  const rest: Track[] = []
  for (const t of tracks) {
    const artist = t.artists[0] ?? ''
    const count = (counts.get(artist) ?? 0) + 1
    counts.set(artist, count)
    ;(count <= max ? first : rest).push(t)
  }
  return [...first, ...rest]
}

export function hitsTitle(difficulty: Difficulty): string {
  return `${DIFFICULTIES.find((d) => d.value === difficulty)!.label} hits`
}
