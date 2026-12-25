export interface Track {
  id: string
  name: string
  artists: string[]
  isrc?: string
  albumArt?: string
}

export type Difficulty = 'easy' | 'medium' | 'hard' | 'impossible'

export interface GameData {
  title: string
  type: 'playlist' | 'artist' | 'hits'
  tracks: Track[]
}

export type GuessResult =
  | { kind: 'skip' }
  | { kind: 'wrong'; track: Track }
  | { kind: 'correct'; track: Track }
