import type { Difficulty, GameData, GuessResult, Track } from './game'

export interface RoomSettings {
  /**
   * `hits`: the built-in list of hit songs. `link`: a Spotify playlist or artist the host picks.
   * `shared`: every player adds songs in the lobby.
   */
  source: 'hits' | 'link' | 'shared'
  /** Hits only: how well-known the songs are. */
  difficulty: Difficulty
  /** Shared songs only. `remote`: everyone guesses on their own device. `local`: the group guesses together on the host's. */
  place: 'remote' | 'local'
  /** Shared songs only: how many each player may add. */
  songsEach: number
  /** `type`: search for the title. `choice`: tap one of four options. */
  mode: 'type' | 'choice'
  /** Songs per game, or the whole playlist (links only). Shared games always play everything. */
  rounds: number | 'all'
  /** Time limit per round. */
  seconds: number
  /** Typing mode: whether the search also matches artist names. */
  searchArtists: boolean
  /**
   * Play on every device, or only the host's (everyone in one room, answering on their phones). Typing mode has growing
   * clips on every device, but one shared speaker plays the song for everyone at once.
   */
  audio: 'everyone' | 'host'
}

export type RoomPhase = 'lobby' | 'loading' | 'playing' | 'reveal' | 'finished'

export interface PlaylistSummary {
  title: string
  type: GameData['type']
  count: number
}

export type EntryStatus = 'playing' | 'correct' | 'failed'

export interface RoomPlayerView {
  id: string
  name: string
  score: number
  connected: boolean
  /** Pressed the ready button in the lobby. The host doesn't need to: starting the game says it for them. */
  ready: boolean
  /** Playing in the current round (false for anyone who joined partway through). */
  inRound: boolean
  /** Shared songs: how many they've added in the lobby. */
  songs: number
  /** Shared songs: added the current song, so they sit this round out. */
  picked: boolean
  /** Finished the current round, right or wrong. */
  done: boolean
  /** Only present once the round is over. */
  result?: { correct: boolean; points: number; ms: number | null }
}

export interface RoomRoundView {
  number: number
  total: number
  /** Null while the server is still looking for the next song. */
  previewUrl: string | null
  /** Shared songs: names of whoever added this one. */
  pickedBy: string[]
  /** Server timestamps; null until every device has loaded the song. `endsAt` stays null if there's no time limit. */
  startsAt: number | null
  endsAt: number | null
  /** Multiple choice only, sent once the round starts. */
  options: Track[] | null
  /** Your own progress; null if you're not guessing this round. */
  you: { status: EntryStatus; stage: number; guesses: GuessResult[]; pick: string | null; points: number } | null
  /** Sent once the round is over. */
  answer: Track | null
  /** Null when the host moves on by hand. */
  nextAt: number | null
  /** The next song, so devices can load it during the reveal. */
  preloadUrl: string | null
}

export interface TeamResult {
  score: number
  guessed: number
  played: number
}

/** Everything one player can see. The server resends it in full after every change. */
export interface RoomView {
  code: string
  you: string
  hostId: string | null
  settings: RoomSettings
  /** What the songs come from. Null for shared songs, or until the host loads a link. */
  playlist: PlaylistSummary | null
  /** Shared songs: the ones you've added. Nobody else gets to see them. */
  songs: Track[]
  /** The group's shared result when guessing together on one device, otherwise null. */
  team: TeamResult | null
  phase: RoomPhase
  players: RoomPlayerView[]
  round: RoomRoundView | null
}

export type ClientMessage =
  | { type: 'join'; token: string; name: string }
  | { type: 'leave' }
  | { type: 'sync'; sent: number }
  // In the lobby
  | { type: 'lobbyReady'; ready: boolean }
  | { type: 'addSong'; track: Track }
  | { type: 'removeSong'; trackId: string }
  // Host only
  | { type: 'kick'; playerId: string }
  | { type: 'settings'; patch: Partial<RoomSettings> }
  | { type: 'start' }
  | { type: 'next' }
  | { type: 'lobby' }
  // In a round. Each names its round so a late message can't leak into the next one.
  | { type: 'ready'; round: number }
  | { type: 'skip'; round: number; to: number }
  /** With shared songs you can guess any song there is, so `track` says which one it was. */
  | { type: 'guess'; round: number; trackId: string; track?: Track }
  | { type: 'giveUp'; round: number }
  | { type: 'pick'; round: number; trackId: string }

export type ServerMessage =
  | { type: 'view'; view: RoomView }
  | { type: 'tracks'; tracks: Track[] }
  | { type: 'sync'; sent: number; now: number }
  | { type: 'error'; message: string }
