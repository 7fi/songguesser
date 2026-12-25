export interface Track {
  id: string
  name: string
  artists: string[]
  isrc?: string
  albumArt?: string
}

export interface GameData {
  title: string
  type: 'playlist' | 'artist'
  tracks: Track[]
}
