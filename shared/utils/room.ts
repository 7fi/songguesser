import type { RoomSettings, RoomView } from '../types/room'

export const ROOM_CODE_LENGTH = 6
/** No I, L or O: they're easy to misread when someone reads a code out loud. */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ'

export const MAX_PLAYERS = 20
export const MAX_NAME_LENGTH = 20
/** Multiple choice needs this many different songs to fill the options. */
export const CHOICE_OPTIONS = 4

/** Songs per game. */
export const ROUND_OPTIONS: RoomSettings['rounds'][] = [5, 10, 20, 30, 'all']

/** Time limits per song. Multiple choice can't outlast the 30s previews. */
export const SECONDS_OPTIONS = {
  type: [30, 60, 90, 120],
  choice: [10, 15, 20, 30],
}

export const DEFAULT_SETTINGS: RoomSettings = {
  mode: 'type',
  rounds: 10,
  seconds: 60,
  searchArtists: true,
  audio: 'everyone',
}

/** WebSocket close codes the client treats as final (no reconnecting). */
export const CLOSE_REPLACED = 4001
export const CLOSE_FULL = 4003
export const CLOSE_NOT_FOUND = 4004
export const CLOSE_KICKED = 4005

/** Keepalive so clients notice a dead connection. Plain strings, so Cloudflare can answer without waking the room. */
export const ROOM_PING = 'ping'
export const ROOM_PONG = 'pong'

export function normalizeRoomCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z]/g, '').slice(0, ROOM_CODE_LENGTH)
}

export function isRoomCode(code: string): boolean {
  return code.length === ROOM_CODE_LENGTH && [...code].every((c) => ROOM_CODE_ALPHABET.includes(c))
}

/** In typing mode everyone plays their own clips, so one shared speaker only makes sense for multiple choice. */
export function isHostAudio(settings: RoomSettings): boolean {
  return settings.mode === 'choice' && settings.audio === 'host'
}

/** Who the host is still waiting for. Anyone away doesn't count, so a closed tab can't block the game. */
export function notReady<P extends Pick<RoomView['players'][number], 'id' | 'connected' | 'ready'>>(players: P[], hostId: string | null): P[] {
  return players.filter((p) => p.connected && !p.ready && p.id !== hostId)
}

/** Apply an untrusted settings patch, ignoring anything invalid. */
export function mergeSettings(current: RoomSettings, patch: Partial<RoomSettings>): RoomSettings {
  const next = { ...current }
  if (patch.mode === 'type' || patch.mode === 'choice') next.mode = patch.mode
  if (ROUND_OPTIONS.includes(patch.rounds!)) next.rounds = patch.rounds!
  if (typeof patch.searchArtists === 'boolean') next.searchArtists = patch.searchArtists
  if (patch.audio === 'everyone' || patch.audio === 'host') next.audio = patch.audio

  const allowed = SECONDS_OPTIONS[next.mode]
  if (allowed.includes(patch.seconds as number)) next.seconds = patch.seconds!
  else if (next.mode !== current.mode || !allowed.includes(next.seconds)) next.seconds = next.mode === 'type' ? 60 : 20
  return next
}
