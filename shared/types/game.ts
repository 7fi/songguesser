export interface Track {
  id: string
  name: string
  /** Main artist first. */
  artists: string[]
  isrc?: string
  albumArt?: string
}

export type Difficulty = 'easy' | 'medium' | 'hard' | 'impossible'

export interface GameData {
  title: string
  type: 'playlist' | 'artist' | 'hits'
  /** Only set for a game of hits. */
  difficulty?: Difficulty
  tracks: Track[]
}

/** How a song in typing mode ended, for the list on the final screen. */
export interface SongResult {
  track: Track
  won: boolean
  points: number
  /** Length of the last clip heard. */
  seconds: number
}

export type GuessResult =
  | { kind: 'skip' }
  | { kind: 'wrong'; track: Track }
  | { kind: 'correct'; track: Track }
