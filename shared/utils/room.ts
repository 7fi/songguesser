import type { Track } from '../types/game'
import type { RoomSettings, RoomView } from '../types/room'
import { isDeezerId } from './deezer'
import { isDifficulty } from './hits'

export const ROOM_CODE_LENGTH = 6
/** No I, L or O: they're easy to misread when someone reads a code out loud. */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ'

export const MAX_PLAYERS = 20
export const MAX_NAME_LENGTH = 20
/** Multiple choice needs this many different songs to fill the options. */
export const CHOICE_OPTIONS = 4

/** Songs per game. There are too many hits to play them all. */
export function roundOptions(source: RoomSettings['source']): RoomSettings['rounds'][] {
  return source === 'hits' ? [5, 10, 20, 30] : [5, 10, 20, 30, 'all']
}

/** Shared songs: how many each player may add. */
export const SONGS_EACH_OPTIONS = [1, 3, 5, 10]

/** Time limits per song. When the song plays for everyone at once, they can't outlast the 30s previews. */
export function secondsOptions(settings: RoomSettings): number[] {
  return isClips(settings) ? [20, 30, 60, 90] : [10, 15, 20, 30]
}

function defaultSeconds(settings: RoomSettings): number {
  if (isClips(settings)) return 60
  return settings.mode === 'type' ? 30 : 20 // typing takes longer than tapping
}

export const DEFAULT_SETTINGS: RoomSettings = {
  source: 'hits',
  difficulty: 'medium',
  place: 'remote',
  songsEach: 3,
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

/** Everyone adds songs from their own phone, then the group guesses together on the host's device. */
export function isLocal(settings: RoomSettings): boolean {
  return settings.source === 'shared' && settings.place === 'local'
}

/** A group typing guesses on one device can take as long as it likes. */
export function isTimed(settings: RoomSettings): boolean {
  return !(isLocal(settings) && settings.mode === 'type')
}

/** Only the host's device plays the music. */
export function isHostAudio(settings: RoomSettings): boolean {
  return isLocal(settings) || settings.audio === 'host'
}

/**
 * Clips grow at the guesser's own pace. Otherwise the song plays once for everyone and the fastest answer scores most,
 * which is the only way for people typing on their own devices to share one speaker.
 */
export function isClips(settings: RoomSettings): boolean {
  return settings.mode === 'type' && (isLocal(settings) || settings.audio === 'everyone')
}

/** Who the host is still waiting for. Anyone away doesn't count, so a closed tab can't block the game. */
export function notReady<P extends Pick<RoomView['players'][number], 'id' | 'connected' | 'ready'>>(players: P[], hostId: string | null): P[] {
  return players.filter((p) => p.connected && !p.ready && p.id !== hostId)
}

/** Apply an untrusted settings patch, ignoring anything invalid. */
export function mergeSettings(current: RoomSettings, patch: Partial<RoomSettings>): RoomSettings {
  const next = { ...current }
  if (patch.source === 'hits' || patch.source === 'link' || patch.source === 'shared') next.source = patch.source
  if (isDifficulty(patch.difficulty)) next.difficulty = patch.difficulty
  if (patch.place === 'remote' || patch.place === 'local') next.place = patch.place
  if (SONGS_EACH_OPTIONS.includes(patch.songsEach!)) next.songsEach = patch.songsEach!
  if (patch.mode === 'type' || patch.mode === 'choice') next.mode = patch.mode
  const rounds = roundOptions(next.source)
  if (rounds.includes(patch.rounds!)) next.rounds = patch.rounds!
  else if (!rounds.includes(next.rounds)) next.rounds = 30
  if (typeof patch.searchArtists === 'boolean') next.searchArtists = patch.searchArtists
  if (patch.audio === 'everyone' || patch.audio === 'host') next.audio = patch.audio

  const allowed = secondsOptions(next)
  const newKind = next.mode !== current.mode || isClips(next) !== isClips(current)
  if (allowed.includes(patch.seconds as number)) next.seconds = patch.seconds!
  else if (newKind || !allowed.includes(next.seconds)) next.seconds = defaultSeconds(next)
  return next
}

/** Plenty for any real song. */
const MAX_ARTISTS = 30

const isShortText = (v: unknown): v is string => typeof v === 'string' && !!v.trim() && v.length <= 300

/** Rebuild a song found with the song search from an untrusted message, or null if it isn't one. */
export function parseSong(raw: unknown): Track | null {
  const t = raw as Partial<Track> | null
  if (!t || typeof t !== 'object' || typeof t.id !== 'string' || !isDeezerId(t.id)) return null
  if (!isShortText(t.name) || !Array.isArray(t.artists) || !t.artists.length || !t.artists.every(isShortText)) return null
  const song: Track = { id: t.id, name: t.name, artists: t.artists.slice(0, MAX_ARTISTS) }
  if (typeof t.isrc === 'string' && /^[A-Z0-9]{12}$/i.test(t.isrc)) song.isrc = t.isrc
  if (isShortText(t.albumArt) && /^https:\/\/[a-z0-9-]+\.dzcdn\.net\//.test(t.albumArt)) song.albumArt = t.albumArt
  return song
}
