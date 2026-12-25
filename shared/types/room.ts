import type { GameData, GuessResult, Track } from './game'

export interface RoomSettings {
  /** `type`: search for the title, with growing clips. `choice`: tap one of four options, fastest wins. */
  mode: 'type' | 'choice'
  /** Songs per game, or the whole playlist. */
  rounds: number | 'all'
  /** Time limit per round. */
  seconds: number
  /** Typing mode: whether the search also matches artist names. */
  searchArtists: boolean
  /** Multiple choice: play on every device, or only the host's (everyone in one room, phones as buzzers). */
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
  /** Server timestamps; null until every device has loaded the song. */
  startsAt: number | null
  endsAt: number | null
  /** Multiple choice only, sent once the round starts. */
  options: Track[] | null
  /** Your own progress; null if you joined partway through. */
  you: { status: EntryStatus; stage: number; guesses: GuessResult[]; pick: string | null; points: number } | null
  /** Sent once the round is over. */
  answer: Track | null
  nextAt: number | null
  /** The next song, so devices can load it during the reveal. */
  preloadUrl: string | null
}

/** Everything one player can see. The server resends it in full after every change. */
export interface RoomView {
  code: string
  you: string
  hostId: string | null
  settings: RoomSettings
  playlist: PlaylistSummary | null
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
  // Host only
  | { type: 'kick'; playerId: string }
  | { type: 'settings'; patch: Partial<RoomSettings> }
  | { type: 'start' }
  | { type: 'next' }
  | { type: 'lobby' }
  // In a round. Each names its round so a late message can't leak into the next one.
  | { type: 'ready'; round: number }
  | { type: 'skip'; round: number; to: number }
  | { type: 'guess'; round: number; trackId: string }
  | { type: 'giveUp'; round: number }
  | { type: 'pick'; round: number; trackId: string }

export type ServerMessage =
  | { type: 'view'; view: RoomView }
  | { type: 'tracks'; tracks: Track[] }
  | { type: 'sync'; sent: number; now: number }
  | { type: 'error'; message: string }
