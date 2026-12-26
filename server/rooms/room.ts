import type { Difficulty, GameData, GuessResult, Track } from '../../shared/types/game'
import type {
  ClientMessage,
  EntryStatus,
  PlaylistSummary,
  RoomPhase,
  RoomSettings,
  RoomView,
  ServerMessage,
  TeamResult,
} from '../../shared/types/room'
import { hitsTitle, limitPerArtist } from '../../shared/utils/hits'
import { normalizeTitle, sameSong } from '../../shared/utils/normalize'
import {
  CHOICE_OPTIONS,
  CLOSE_FULL,
  CLOSE_KICKED,
  CLOSE_REPLACED,
  DEFAULT_SETTINGS,
  MAX_NAME_LENGTH,
  MAX_PLAYERS,
  isClips,
  isHostAudio,
  isLocal,
  isTimed,
  mergeSettings,
  notReady,
  parseSong,
} from '../../shared/utils/room'
import { POINTS, STAGES, speedPoints } from '../../shared/utils/scoring'
import { shuffle } from '../../shared/utils/shuffle'

export const COUNTDOWN_MS = 3000
export const REVEAL_MS = 9000
/** How long to wait for slow devices to load a song before starting without them. */
export const READY_TIMEOUT_MS = 8000
/** Answers sent right at the buzzer still count if they arrive within this window. */
export const ANSWER_GRACE_MS = 500
const FIND_SONG_TIMEOUT_MS = 20_000
/** Songs in a row without audio before giving up; that many usually means Deezer is unreachable. */
export const MAX_MISSES = 20
/** ...or this long without finding any, if lookups are slow. */
const MAX_SEARCH_MS = 15_000
/** A phone that locks or switches apps drops its connection; don't hand over the host role right away. */
export const HOST_GRACE_MS = 30_000
/** A round waits this long for someone who refreshed or lost signal before moving on without them. */
export const RECONNECT_GRACE_MS = 6000
export const EMPTY_ROOM_TTL_MS = 60 * 60_000
/** Typed guesses per song when they only cost time. More than anyone could type; it stops scripts from trying every song. */
export const MAX_GUESSES = 20

/** Key for the one shared entry when a group guesses together on the host's device. */
const TEAM = 'team'

interface Player {
  id: string
  /** Secret known only to that player's browser, so they can reconnect as themselves. */
  token: string
  name: string
  score: number
  ready: boolean
  connected: boolean
  disconnectedAt: number | null
}

/** A song a player added to the shared playlist. Tied to their token, which stays the same if they leave and rejoin. */
interface Submission {
  track: Track
  token: string
  name: string
}

interface Entry {
  status: EntryStatus
  stage: number
  guesses: ({ kind: 'skip' } | { kind: 'wrong' | 'correct'; trackId: string })[]
  pick: string | null
  points: number
  ms: number | null
}

interface Round {
  number: number
  trackId: string | null
  previewUrl: string | null
  startsAt: number | null
  endsAt: number | null
  options: string[] | null
  /** Players whose device has loaded the song. */
  ready: string[]
  /** By player id, or just `TEAM`. */
  entries: Record<string, Entry>
  /** Shared songs: who added this one. */
  pickers?: Pick<Submission, 'token' | 'name'>[]
  /** Songs from outside the playlist that came up this round: wrong options and guesses. */
  extras?: Track[]
}

/** Everything needed to resume a room (apart from its tracks, which are stored separately as they can be large). */
export interface RoomState {
  code: string
  /** Whoever opened the room; gets the host role back when they reconnect. */
  ownerId: string | null
  hostId: string | null
  settings: RoomSettings
  playlist: PlaylistSummary | null
  submissions: Submission[]
  team: TeamResult
  players: Player[]
  /** Tokens of players the host removed, so they can't come straight back. */
  kicked: string[]
  phase: RoomPhase
  round: Round | null
  totalRounds: number
  /** Bumped per game so slow lookups from an abandoned game are ignored. */
  gameId: number
  queue: string[]
  /** Songs already used in this room, picked last in later games. */
  played: string[]
  /** The same for hits, which outlast a change of playlist. */
  playedHits: string[]
  next: { trackId: string; previewUrl: string; decoys?: Track[] } | null
  /** When the current phase moves on by itself. Null in the lobby, while waiting on the host, or with nobody connected. */
  deadline: number | null
  emptySince: number | null
}

export interface RoomConnection {
  playerId: string | null
  send(data: string): void
  close(code: number, reason: string): void
}

/** What a room needs from wherever it runs (Durable Object, Node, tests). */
export interface RoomPlatform {
  connections(): RoomConnection[]
  save(state: RoomState): void
  saveTracks(tracks: Track[]): void
  /** Call `room.onAlarm()` at this time, replacing any earlier alarm. */
  setAlarm(at: number | null): void
  /** The room expired: drop it and anything stored for it. */
  destroy(): void
  /** The built-in hit songs. `get` finds one from any difficulty. */
  hits: { list(difficulty: Difficulty): Track[]; get(id: string): Track | undefined }
  findPreview(track: Track): Promise<string | null>
  /** Wrong answers to go with a song from the shared playlist. */
  findDecoys(track: Track): Promise<Track[]>
}

const newTeam = (): TeamResult => ({ score: 0, guessed: 0, played: 0 })

export function newRoomState(code: string): RoomState {
  return {
    code,
    ownerId: null,
    hostId: null,
    settings: { ...DEFAULT_SETTINGS },
    playlist: null,
    submissions: [],
    team: newTeam(),
    players: [],
    kicked: [],
    phase: 'lobby',
    round: null,
    totalRounds: 0,
    gameId: 0,
    queue: [],
    played: [],
    playedHits: [],
    next: null,
    deadline: null,
    emptySince: Date.now(),
  }
}

/**
 * The authoritative game for one room. All rules live here; the platform only moves bytes and wakes it up.
 */
export class Room {
  private byId = new Map<string, Track>()
  private lookup: { gameId: number; promise: Promise<void> } | null = null

  constructor(
    private state: RoomState,
    private tracks: Track[],
    private platform: RoomPlatform,
  ) {
    // Missing from rooms saved before these existed
    state.kicked ??= []
    state.submissions ??= []
    state.playedHits ??= []
    state.team ??= newTeam()
    // Also replaces choices that no longer exist
    state.settings = mergeSettings({ ...DEFAULT_SETTINGS, ...state.settings }, {})
    this.indexTracks()
  }

  /** Save, schedule and broadcast the current state. Also run after a restart, when connections may have dropped. */
  resume() {
    const live = new Set(this.platform.connections().map((c) => c.playerId))
    for (const p of this.state.players) if (p.connected && !live.has(p.id)) this.markDisconnected(p)
    this.commit()
  }

  // -------------------------------------------------------------------------
  // Input

  async onMessage(conn: RoomConnection, raw: string) {
    let msg: ClientMessage
    try {
      msg = JSON.parse(raw)
    } catch {
      return
    }
    if (!msg || typeof msg !== 'object') return

    if (msg.type === 'sync') return this.send(conn, { type: 'sync', sent: Number(msg.sent), now: Date.now() })
    if (msg.type === 'join') return this.join(conn, msg.token, msg.name)

    const player = this.state.players.find((p) => p.id === conn.playerId)
    if (!player) return

    switch (msg.type) {
      case 'leave':
        return this.removePlayer(player, 1000, 'Left')
      case 'lobbyReady':
        if (this.state.phase !== 'lobby') return
        player.ready = msg.ready === true
        return this.commit()
      case 'addSong':
        return this.addSong(conn, player, msg.track)
      case 'removeSong':
        if (this.state.phase !== 'lobby') return
        this.state.submissions = this.state.submissions.filter((x) => x.token !== player.token || x.track.id !== msg.trackId)
        return this.commit()
      case 'kick':
      case 'settings':
      case 'start':
      case 'next':
      case 'lobby':
        if (player.id === this.state.hostId) return this.onHostMessage(conn, msg)
        return
      case 'ready':
      case 'skip':
      case 'guess':
      case 'giveUp':
      case 'pick':
        if (msg.round === this.state.round?.number) return this.onRoundMessage(player, msg)
    }
  }

  onClose(conn: RoomConnection) {
    const player = this.state.players.find((p) => p.id === conn.playerId)
    if (!player?.connected) return
    // The same player may already be back on a newer connection
    if (this.platform.connections().some((c) => c !== conn && c.playerId === player.id)) return
    this.markDisconnected(player)
    this.checkProgress()
    this.commit()
  }

  async onAlarm() {
    const s = this.state
    const now = Date.now()
    if (s.emptySince !== null && now >= s.emptySince + EMPTY_ROOM_TTL_MS) return this.platform.destroy()

    const handover = this.hostHandoverAt()
    if (handover !== null && now >= handover) {
      s.hostId = this.connected()[0]!.id
    }
    if (s.deadline !== null && now >= s.deadline) return this.onDeadline()
    this.checkProgress()
    this.commit()
  }

  /** Called over HTTP, since fetching a big playlist can take a few seconds. */
  setPlaylist(token: string, data: GameData): 'ok' | 'forbidden' | 'in-game' {
    const s = this.state
    if (!this.isHost(token)) return 'forbidden'
    if (s.phase !== 'lobby') return 'in-game'
    this.tracks = data.tracks
    this.indexTracks()
    this.platform.saveTracks(data.tracks)
    s.playlist = { title: data.title, type: data.type, count: data.tracks.length }
    s.played = []
    this.commit()
    return 'ok'
  }

  private get shared(): boolean {
    return this.state.settings.source === 'shared'
  }

  private get hits(): boolean {
    return this.state.settings.source === 'hits'
  }

  /** Every song the next game could use. */
  private pool(): Track[] {
    if (this.shared) return this.sharedTracks()
    return this.hits ? this.platform.hits.list(this.state.settings.difficulty) : this.tracks
  }

  private get local(): boolean {
    return isLocal(this.state.settings)
  }

  private addSong(conn: RoomConnection, player: Player, raw: unknown) {
    const s = this.state
    const track = parseSong(raw)
    if (!track || !this.shared || s.phase !== 'lobby') return
    const mine = this.songsBy(player)
    if (mine.length >= s.settings.songsEach) return this.send(conn, { type: 'error', message: 'You can’t add any more songs.' })
    if (mine.some((t) => sameSong(t, track))) return this.send(conn, { type: 'error', message: 'You already added that song.' })
    s.submissions.push({ track, token: player.token, name: player.name })
    this.commit()
  }

  private songsBy(player: Player): Track[] {
    return this.state.submissions.filter((x) => x.token === player.token).map((x) => x.track)
  }

  /** The shared playlist: everyone's songs up to the limit, with a song that several people added listed once. */
  private sharedTracks(): Track[] {
    const counts = new Map<string, number>()
    const tracks: Track[] = []
    for (const { track, token } of this.state.submissions) {
      const count = (counts.get(token) ?? 0) + 1
      counts.set(token, count)
      if (count <= this.state.settings.songsEach && !tracks.some((t) => sameSong(t, track))) tracks.push(track)
    }
    return tracks
  }

  /** Whoever added this song would know it straight away. */
  private isPicker(player: Player): boolean {
    return !!this.state.round?.pickers?.some((p) => p.token === player.token)
  }

  /** Any song this room knows about. */
  private track(id: string): Track | undefined {
    return (
      (this.hits ? this.platform.hits.get(id) : this.byId.get(id)) ??
      this.state.submissions.find((x) => x.track.id === id)?.track ??
      this.state.round?.extras?.find((t) => t.id === id)
    )
  }

  isHost(token: string): boolean {
    return this.state.players.some((p) => p.token === token && p.id === this.state.hostId)
  }

  // -------------------------------------------------------------------------
  // Players

  private join(conn: RoomConnection, token: unknown, rawName: unknown) {
    const s = this.state
    if (typeof token !== 'string' || token.length < 16 || token.length > 100) return
    if (conn.playerId) return
    if (s.kicked.includes(token)) return conn.close(CLOSE_KICKED, 'Removed by the host')

    let player = s.players.find((p) => p.token === token)
    if (!player) {
      if (this.connected().length >= MAX_PLAYERS) return conn.close(CLOSE_FULL, 'Room is full')
      player = {
        id: crypto.randomUUID(),
        token,
        name: this.uniqueName(rawName),
        score: 0,
        ready: false,
        connected: true,
        disconnectedAt: null,
      }
      s.players.push(player)
    }

    conn.playerId = player.id
    for (const other of this.platform.connections()) {
      if (other !== conn && other.playerId === player.id) other.close(CLOSE_REPLACED, 'Opened somewhere else')
    }
    player.connected = true
    player.disconnectedAt = null
    s.emptySince = null
    s.ownerId ??= player.id
    if (player.id === s.ownerId || !s.hostId) s.hostId = player.id

    // Pick up a game that paused because everyone was gone
    if (s.deadline === null && (s.phase === 'loading' || (s.phase === 'reveal' && !this.local))) s.deadline = Date.now() + 2000

    if (s.phase !== 'lobby' && s.phase !== 'finished') this.sendTracks(conn)
    this.commit()
  }

  private removePlayer(player: Player, closeCode: number, reason: string) {
    const s = this.state
    const conns = this.platform.connections().filter((c) => c.playerId === player.id)
    for (const conn of conns) conn.playerId = null
    s.players = s.players.filter((p) => p !== player)
    if (s.round) delete s.round.entries[player.id]
    // Once a game is running, their songs stay in it
    if (s.phase === 'lobby') s.submissions = s.submissions.filter((x) => x.token !== player.token)
    if (s.ownerId === player.id) s.ownerId = null
    if (s.hostId === player.id) s.hostId = (this.connected()[0] ?? s.players[0])?.id ?? null
    s.ownerId ??= s.hostId
    if (!this.connected().length) s.emptySince ??= Date.now()
    for (const conn of conns) conn.close(closeCode, reason)
    this.checkProgress()
    this.commit()
  }

  private markDisconnected(player: Player) {
    player.connected = false
    player.disconnectedAt = Date.now()
    if (!this.connected().length) this.state.emptySince ??= Date.now()
  }

  /**
   * Forget players who left without saying so, once their score no longer matters. Anyone who added songs stays:
   * people lock their phones after adding them.
   */
  private pruneDisconnected() {
    const s = this.state
    const added = new Set(this.shared ? s.submissions.map((x) => x.token) : [])
    s.players = s.players.filter((p) => p.connected || p.id === s.hostId || p.id === s.ownerId || added.has(p.token))
  }

  private connected(): Player[] {
    return this.state.players.filter((p) => p.connected)
  }

  /** Players a round should include: anyone connected, or only just dropped and likely on their way back. */
  private present(): Player[] {
    return this.state.players.filter((p) => p.connected || Date.now() < p.disconnectedAt! + RECONNECT_GRACE_MS)
  }

  /** When to stop waiting for the next dropped player. */
  private reconnectGraceEndsAt(): number | null {
    if (this.state.phase !== 'loading' && this.state.phase !== 'playing') return null
    const times = this.present().flatMap((p) => (p.connected ? [] : p.disconnectedAt! + RECONNECT_GRACE_MS))
    return times.length ? Math.min(...times) : null
  }

  private uniqueName(raw: unknown): string {
    const base = (typeof raw === 'string' ? raw : '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LENGTH) || 'Player'
    const taken = new Set(this.state.players.map((p) => p.name.toLowerCase()))
    let name = base
    for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${base} ${i}`
    return name
  }

  private hostHandoverAt(): number | null {
    const host = this.state.players.find((p) => p.id === this.state.hostId)
    if (!host || host.connected || !this.connected().length) return null
    return host.disconnectedAt! + HOST_GRACE_MS
  }

  // -------------------------------------------------------------------------
  // Host controls

  private async onHostMessage(conn: RoomConnection, msg: Extract<ClientMessage, { type: 'kick' | 'settings' | 'start' | 'next' | 'lobby' }>) {
    const s = this.state
    switch (msg.type) {
      case 'kick': {
        const target = s.players.find((p) => p.id === msg.playerId)
        if (s.phase !== 'lobby' || !target || target.id === s.hostId) return
        s.kicked.push(target.token)
        return this.removePlayer(target, CLOSE_KICKED, 'Removed by the host')
      }

      case 'settings':
        if (s.phase !== 'lobby' || !msg.patch || typeof msg.patch !== 'object') return
        s.settings = mergeSettings(s.settings, msg.patch)
        return this.commit()

      case 'start':
        if (s.phase !== 'lobby') return
        if (this.shared) {
          if (!s.submissions.length) return this.send(conn, { type: 'error', message: 'Add some songs first.' })
          if (!this.local && this.connected().length < 2) {
            return this.send(conn, { type: 'error', message: 'You need someone else to guess your songs.' })
          }
        } else if (!this.hits && !s.playlist) return this.send(conn, { type: 'error', message: 'Add a playlist first.' })
        if (!this.shared && !this.hits && s.settings.mode === 'choice' && !this.hasEnoughForChoice()) {
          return this.send(conn, {
            type: 'error',
            message: `Multiple choice needs at least ${CHOICE_OPTIONS} different songs.`,
          })
        }
        if (notReady(s.players, s.hostId).length) {
          return this.send(conn, { type: 'error', message: 'Not everyone is ready yet.' })
        }
        return this.startGame()

      case 'next':
        if (s.phase === 'reveal') return this.advance()
        return

      case 'lobby':
        if (s.phase !== 'lobby') this.returnToLobby()
        return
    }
  }

  private returnToLobby() {
    const s = this.state
    if (this.shared) {
      // Songs people have heard are used up; any the game didn't get to are kept for the next one
      const heard = s.played.flatMap((id) => (this.byId.has(id) ? [] : (this.track(id) ?? [])))
      s.submissions = s.submissions.filter((x) => !heard.some((t) => sameSong(t, x.track)))
      s.played = s.played.filter((id) => this.byId.has(id))
    }
    s.team = newTeam()
    s.gameId++
    s.phase = 'lobby'
    s.round = null
    s.next = null
    s.queue = []
    s.deadline = null
    for (const p of s.players) {
      p.score = 0
      p.ready = false
    }
    this.pruneDisconnected()
    this.commit()
  }

  private hasEnoughForChoice(): boolean {
    return new Set(this.tracks.map((t) => normalizeTitle(t.name))).size >= CHOICE_OPTIONS
  }

  // -------------------------------------------------------------------------
  // Game flow: loading → playing → reveal → loading → … → finished

  private startGame() {
    const s = this.state
    const played = new Set(this.hits ? s.playedHits : s.played)
    const songs = shuffle(this.pool())
    const fresh = songs.filter((t) => !played.has(t.id))
    const repeats = songs.filter((t) => played.has(t.id))
    let ids = [...fresh, ...repeats].map((t) => t.id)
    // The queue is saved after every change, so keep only as many of the thousands of hits as a game could get through
    if (this.hits) ids = [...limitPerArtist(fresh), ...limitPerArtist(repeats)].slice(0, Number(s.settings.rounds) + MAX_MISSES).map((t) => t.id)
    s.gameId++
    s.queue = ids
    s.next = null
    s.round = null
    s.totalRounds = this.shared || s.settings.rounds === 'all' ? ids.length : Math.min(s.settings.rounds, ids.length)
    this.pruneDisconnected()
    for (const p of s.players) p.score = 0
    s.team = newTeam()
    for (const conn of this.platform.connections()) if (conn.playerId) this.sendTracks(conn)
    return this.startRound(1)
  }

  private async startRound(number: number) {
    const s = this.state
    const gameId = s.gameId
    s.phase = 'loading'
    s.round = { number, trackId: null, previewUrl: null, startsAt: null, endsAt: null, options: null, ready: [], entries: {} }
    s.deadline = Date.now() + FIND_SONG_TIMEOUT_MS
    this.commit()

    await this.findNextSong()
    // Things may have moved on while we were waiting
    const round = this.state.round
    if (s.gameId !== gameId || s.phase !== 'loading' || round?.number !== number || round.previewUrl) return

    if (!s.next) return this.stopWithoutSongs()
    round.trackId = s.next.trackId
    round.previewUrl = s.next.previewUrl
    if (this.shared) {
      const track = this.track(round.trackId)!
      round.pickers = s.submissions.filter((x) => sameSong(x.track, track)).map(({ token, name }) => ({ token, name }))
      round.extras = s.next.decoys ?? []
    }
    const played = this.hits ? 'playedHits' : 'played'
    s[played] = [...s[played].filter((id) => id !== round.trackId), round.trackId]
    s.next = null
    s.deadline = Date.now() + READY_TIMEOUT_MS
    this.commit()
  }

  /** Fill `state.next` with a song that has audio. Safe to call repeatedly; only one lookup runs at a time. */
  private findNextSong(): Promise<void> {
    const s = this.state
    if (s.next) return Promise.resolve()
    if (this.lookup?.gameId === s.gameId) return this.lookup.promise

    const gameId = s.gameId
    const promise = (async () => {
      const giveUpAt = Date.now() + MAX_SEARCH_MS
      for (let misses = 0; s.queue.length && misses < MAX_MISSES && Date.now() < giveUpAt; misses++) {
        const track = this.track(s.queue[0]!)
        const wantsDecoys = this.shared && s.settings.mode === 'choice'
        const [previewUrl, decoys] = await Promise.all([
          track ? this.platform.findPreview(track).catch(() => null) : null,
          track && wantsDecoys ? this.platform.findDecoys(track).catch(() => []) : undefined,
        ])
        if (s.gameId !== gameId) return
        s.queue.shift()
        if (!previewUrl) this.trimTotalRounds()
        if (track && previewUrl) {
          s.next = { trackId: track.id, previewUrl, decoys }
          return
        }
      }
    })().finally(() => {
      if (this.lookup?.promise === promise) this.lookup = null
    })
    this.lookup = { gameId, promise }
    return promise
  }

  /** Songs without audio are skipped, which can leave fewer to play than planned. */
  private trimTotalRounds() {
    const s = this.state
    const round = s.round!
    const used = round.previewUrl ? round.number : round.number - 1
    s.totalRounds = Math.min(s.totalRounds, used + s.queue.length)
  }

  private beginPlaying() {
    const s = this.state
    const round = s.round!
    s.phase = 'playing'
    round.startsAt = Date.now() + COUNTDOWN_MS
    round.endsAt = isTimed(s.settings) ? round.startsAt + s.settings.seconds * 1000 : null
    s.deadline = round.endsAt && round.endsAt + ANSWER_GRACE_MS
    if (s.settings.mode === 'choice') round.options = this.pickOptions(this.track(round.trackId!)!)
    const guessers = this.local ? [TEAM] : this.present().filter((p) => !this.isPicker(p)).map((p) => p.id)
    for (const id of guessers) {
      round.entries[id] = { status: 'playing', stage: 0, guesses: [], pick: null, points: 0, ms: null }
    }
    // Look up the following song now so the reveal can hand it to devices early
    const { gameId } = s
    this.findNextSong().then(() => {
      if (s.gameId === gameId && s.next) this.commit()
    })
    // Everyone here added this song, so there's nobody to guess it
    if (!guessers.length) {
      round.startsAt = Date.now()
      this.endRound()
    }
  }

  private pickOptions(answer: Track): string[] {
    const options = [answer]
    const titles = new Set([normalizeTitle(answer.name)])
    const round = this.state.round!
    // Other people's songs are only a fallback: showing them as wrong options would give them away for later rounds
    const others = this.shared ? [...shuffle(round.extras ?? []), ...shuffle(this.sharedTracks())] : shuffle(this.pool())
    for (const t of others) {
      if (options.length === CHOICE_OPTIONS) break
      const title = normalizeTitle(t.name)
      if (titles.has(title)) continue
      titles.add(title)
      options.push(t)
    }
    if (this.shared) round.extras = options
    return shuffle(options.map((t) => t.id))
  }

  /** Move on early when nobody is left to wait for. Callers commit afterwards. */
  private checkProgress() {
    const s = this.state
    const round = s.round
    if (!round) return
    if (s.phase === 'loading' && round.previewUrl) {
      const listeners = this.present().filter((p) => !isHostAudio(s.settings) || p.id === s.hostId)
      if (listeners.length && listeners.every((p) => round.ready.includes(p.id))) this.beginPlaying()
    } else if (s.phase === 'playing') {
      const present = this.present()
      const entries = this.local ? [round.entries[TEAM]!] : present.flatMap((p) => round.entries[p.id] ?? [])
      // With shared songs, whoever is left may only be people who added this one
      const canEnd = entries.length || (this.shared && present.length)
      if (canEnd && entries.every((e) => e.status !== 'playing')) this.endRound()
    }
  }

  private endRound() {
    const s = this.state
    const round = s.round!
    s.phase = 'reveal'
    s.deadline = this.local ? null : Date.now() + REVEAL_MS // a group in one room moves on when it's done talking
    for (const [id, entry] of Object.entries(round.entries)) {
      if (entry.status === 'playing') entry.status = 'failed'
      if (id === TEAM) {
        s.team.played++
        if (entry.status === 'correct') s.team.guessed++
        s.team.score += entry.points
        continue
      }
      const player = s.players.find((p) => p.id === id)
      if (player) player.score += entry.points
    }
  }

  private advance() {
    const s = this.state
    const number = s.round!.number
    if (number >= s.totalRounds) return this.finish()
    return this.startRound(number + 1)
  }

  private finish() {
    this.state.phase = 'finished'
    this.state.round = null
    this.state.next = null
    this.state.deadline = null
    this.commit()
  }

  private stopWithoutSongs() {
    const neverStarted = this.state.round!.number === 1
    const playedEverything = !this.state.queue.length
    if (neverStarted) this.returnToLobby()
    else this.finish()
    if (playedEverything && !neverStarted) return
    const message = neverStarted
      ? 'Couldn’t find audio for these songs. Try different ones, or try again in a few minutes.'
      : 'The game ended early because no more songs with audio were found.'
    for (const conn of this.platform.connections()) if (conn.playerId) this.send(conn, { type: 'error', message })
  }

  private onDeadline() {
    const s = this.state
    s.deadline = null
    if (s.phase === 'playing') {
      this.endRound()
      return this.commit()
    }
    // Nobody here: stay paused until someone reconnects
    if (!this.connected().length) return this.commit()
    if (s.phase === 'reveal') return this.advance()
    if (s.phase === 'loading') {
      if (!s.round!.previewUrl) return this.startRound(s.round!.number) // lookup was slow or got lost in a restart
      this.beginPlaying()
    }
    this.commit()
  }

  // -------------------------------------------------------------------------
  // Playing a round

  private onRoundMessage(player: Player, msg: Extract<ClientMessage, { round: number }>) {
    const s = this.state
    const round = s.round!

    if (msg.type === 'ready') {
      if (s.phase !== 'loading' || !round.previewUrl || round.ready.includes(player.id)) return
      round.ready.push(player.id)
      this.checkProgress()
      return this.commit()
    }

    const entry = this.entryOf(player.id)
    const now = Date.now()
    if (s.phase !== 'playing' || entry?.status !== 'playing' || now < round.startsAt!) return
    const answer = this.track(round.trackId!)!
    const clips = isClips(s.settings)
    const speed = () => speedPoints(now - round.startsAt!, s.settings.seconds * 1000)
    const finish = (status: 'correct' | 'failed', points = 0) => {
      entry.status = status
      entry.points = points
      entry.ms = now - round.startsAt!
    }

    if (msg.type === 'pick') {
      if (s.settings.mode !== 'choice' || !round.options?.includes(msg.trackId)) return
      entry.pick = msg.trackId
      const correct = msg.trackId === answer.id
      finish(correct ? 'correct' : 'failed', correct ? speed() : 0)
    } else {
      if (s.settings.mode !== 'type') return
      if (msg.type === 'giveUp') {
        finish('failed')
      } else if (msg.type === 'skip') {
        if (!clips || !Number.isInteger(msg.to) || msg.to <= entry.stage || msg.to > STAGES.length) return
        while (entry.stage < msg.to) {
          entry.guesses.push({ kind: 'skip' })
          entry.stage++
        }
      } else {
        const track = this.shared ? parseSong(msg.track) : this.track(msg.trackId)
        if (!track) return
        if (this.shared && !this.track(track.id)) (round.extras ??= []).push(track)
        if (sameSong(track, answer)) {
          entry.guesses.push({ kind: 'correct', trackId: track.id })
          finish('correct', clips ? POINTS[entry.stage] : speed())
        } else {
          entry.guesses.push({ kind: 'wrong', trackId: track.id })
          if (clips) entry.stage++
          else if (entry.guesses.length >= MAX_GUESSES) finish('failed')
        }
      }
      // Out of clips
      if (entry.stage >= STAGES.length) {
        entry.stage = STAGES.length - 1
        finish('failed')
      }
    }
    this.checkProgress()
    this.commit()
  }

  /** This player's progress in the round. On one shared device, that's the group's, for whoever is host. */
  private entryOf(playerId: string): Entry | undefined {
    const { round, hostId } = this.state
    if (this.local) return playerId === hostId ? round?.entries[TEAM] : undefined
    return round?.entries[playerId]
  }

  // -------------------------------------------------------------------------
  // Output

  private commit() {
    const s = this.state
    this.platform.save(s)

    const times = [
      s.deadline,
      this.hostHandoverAt(),
      this.reconnectGraceEndsAt(),
      s.emptySince === null ? null : s.emptySince + EMPTY_ROOM_TTL_MS,
    ].filter((t): t is number => t !== null)
    this.platform.setAlarm(times.length ? Math.min(...times) : null)

    for (const conn of this.platform.connections()) {
      if (conn.playerId) this.send(conn, { type: 'view', view: this.viewFor(conn.playerId) })
    }
  }

  private viewFor(playerId: string): RoomView {
    const s = this.state
    const round = s.round
    const revealed = s.phase === 'reveal'
    const you = this.entryOf(playerId)
    const me = s.players.find((p) => p.id === playerId)
    return {
      code: s.code,
      you: playerId,
      hostId: s.hostId,
      settings: s.settings,
      playlist: this.playlistView(),
      songs: this.shared && me ? this.songsBy(me) : [],
      team: this.local ? s.team : null,
      phase: s.phase,
      players: s.players.map((p) => {
        const entry = round?.entries[p.id]
        return {
          id: p.id,
          name: p.name,
          score: p.score,
          connected: p.connected,
          ready: !!p.ready,
          inRound: !!entry,
          songs: this.shared ? this.songsBy(p).length : 0,
          picked: this.isPicker(p),
          done: !!entry && entry.status !== 'playing',
          result: revealed && entry ? { correct: entry.status === 'correct', points: entry.points, ms: entry.ms } : undefined,
        }
      }),
      round: round && {
        number: round.number,
        total: s.totalRounds,
        previewUrl: round.previewUrl,
        pickedBy: round.pickers?.map((p) => p.name) ?? [],
        startsAt: round.startsAt,
        endsAt: round.endsAt,
        options: round.options?.map((id) => publicTrack(this.track(id)!)) ?? null,
        you: you
          ? { status: you.status, stage: you.stage, guesses: you.guesses.map((g) => this.guessView(g)), pick: you.pick, points: you.points }
          : null,
        answer: revealed && round.trackId ? this.track(round.trackId)! : null,
        nextAt: revealed ? s.deadline : null,
        preloadUrl: revealed && round.number < s.totalRounds ? (s.next?.previewUrl ?? null) : null,
      },
    }
  }

  private playlistView(): PlaylistSummary | null {
    const { settings, playlist } = this.state
    if (this.shared) return null
    if (!this.hits) return playlist
    return { title: hitsTitle(settings.difficulty), type: 'hits', count: this.pool().length }
  }

  private guessView(g: Entry['guesses'][number]): GuessResult {
    return g.kind === 'skip' ? g : { kind: g.kind, track: publicTrack(this.track(g.trackId)!) }
  }

  /** The songs players can guess from when typing. Only for links: anyone can download the hits, and shared songs are a secret. */
  private sendTracks(conn: RoomConnection) {
    if (this.state.settings.mode !== 'type' || this.state.settings.source !== 'link') return
    this.send(conn, { type: 'tracks', tracks: this.tracks.map(publicTrack) })
  }

  private send(conn: RoomConnection, msg: ServerMessage) {
    try {
      conn.send(JSON.stringify(msg))
    } catch {
      /* connection is closing; its close event will follow */
    }
  }

  private indexTracks() {
    this.byId = new Map(this.tracks.map((t) => [t.id, t]))
  }
}

/** Just what's needed to list a song; keeps big playlists small on the wire. */
function publicTrack(t: Track): Track {
  return { id: t.id, name: t.name, artists: t.artists }
}
