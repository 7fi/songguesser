import type { Difficulty, Track } from '../../shared/types/game'
import data from '../data/hits.json'

/** Written by `scripts/update-hits.ts`. */
interface HitsFile {
  /** How many songs from the top of the list each difficulty uses. */
  counts: Record<Difficulty, number>
  /** Biggest hits first: Deezer id, title, artists with the main one first, cover image id. */
  songs: [number, string, string[], string][]
}
const { counts, songs } = data as unknown as HitsFile

// Built on first use, so requests that don't need it stay quick
let all: Track[] | undefined
let byId: Map<string, Track> | undefined

function allHits(): Track[] {
  return (all ??= songs.map(([id, name, artists, cover]) => ({
    id: `dz${id}`,
    name,
    artists,
    albumArt: cover ? `https://cdn-images.dzcdn.net/images/cover/${cover}/250x250-000000-80-0-0.jpg` : undefined,
  })))
}

/** The built-in list of hit songs. */
export const hits = {
  list: (difficulty: Difficulty): Track[] => allHits().slice(0, counts[difficulty]),
  get: (id: string): Track | undefined => (byId ??= new Map(allHits().map((t) => [t.id, t]))).get(id),
}
