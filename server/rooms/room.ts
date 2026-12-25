import type { GameData, GuessResult, Track } from '../../shared/types/game'
import type {
  ClientMessage,
  EntryStatus,
  PlaylistSummary,
  RoomPhase,
  RoomSettings,
  RoomView,
  ServerMessage,
} from '../../shared/types/room'
import { normalizeTitle, sameSong } from '../../shared/utils/normalize'
import {
  CHOICE_OPTIONS,
  CLOSE_FULL,
  CLOSE_KICKED,
  CLOSE_REPLACED,
  DEFAULT_SETTINGS,
  MAX_NAME_LENGTH,
  MAX_PLAYERS,
  isHostAudio,
  mergeSettings,
  notReady,
} from '../../shared/utils/room'
import { POINTS, STAGES, choicePoints } from '../../shared/utils/scoring'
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
  entries: Record<string, Entry>
}

/** Everything needed to resume a room (apart from its tracks, which are stored separately as they can be large). */
export interface RoomState {
  code: string
  /** Whoever opened the room; gets the host role back when they reconnect. */
  ownerId: string | null
  hostId: string | null
  settings: RoomSettings
  playlist: PlaylistSummary | null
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
  next: { trackId: string; previewUrl: string } | null
  /** When the current phase moves on by itself. Null in the lobby, or while paused with nobody connected. */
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
  findPreview(track: Track): Promise<string | null>
}

export function newRoomState(code: string): RoomState {
  return {
    code,
    ownerId: null,
    hostId: null,
    settings: { ...DEFAULT_SETTINGS },
    playlist: null,
    players: [],
    kicked: [],
    phase: 'lobby',
    round: null,
    totalRounds: 0,
    gameId: 0,
    queue: [],
    played: [],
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
    // Missing from rooms saved before kicking existed
    state.kicked ??= []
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
    if (s.deadline === null && (s.phase === 'loading' || s.phase === 'reveal')) s.deadline = Date.now() + 2000

    if (s.settings.mode === 'type' && s.phase !== 'lobby' && s.phase !== 'finished') this.sendTracks(conn)
    this.commit()
  }

  private removePlayer(player: Player, closeCode: number, reason: string) {
    const s = this.state
    const conns = this.platform.connections().filter((c) => c.playerId === player.id)
    for (const conn of conns) conn.playerId = null
    s.players = s.players.filter((p) => p !== player)
    if (s.round) delete s.round.entries[player.id]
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

  /** Forget players who left without saying so, once their score no longer matters. */
  private pruneDisconnected() {
    const s = this.state
    s.players = s.players.filter((p) => p.connected || p.id === s.hostId || p.id === s.ownerId)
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
        if (!s.playlist) return this.send(conn, { type: 'error', message: 'Add a playlist first.' })
        if (s.settings.mode === 'choice' && !this.hasEnoughForChoice()) {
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
    const played = new Set(s.played)
    const ids = shuffle(this.tracks.map((t) => t.id))
    s.gameId++
    s.queue = [...ids.filter((id) => !played.has(id)), ...ids.filter((id) => played.has(id))]
    s.next = null
    s.round = null
    s.totalRounds = s.settings.rounds === 'all' ? ids.length : Math.min(s.settings.rounds, ids.length)
    this.pruneDisconnected()
    for (const p of s.players) p.score = 0
    if (s.settings.mode === 'type') for (const conn of this.platform.connections()) if (conn.playerId) this.sendTracks(conn)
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
    s.played = [...s.played.filter((id) => id !== round.trackId), round.trackId]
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
        const track = this.byId.get(s.queue[0]!)
        const previewUrl = track ? await this.platform.findPreview(track).catch(() => null) : null
        if (s.gameId !== gameId) return
        s.queue.shift()
        if (!previewUrl) this.trimTotalRounds()
        if (track && previewUrl) {
          s.next = { trackId: track.id, previewUrl }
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
    round.endsAt = round.startsAt + s.settings.seconds * 1000
    s.deadline = round.endsAt + ANSWER_GRACE_MS
    if (s.settings.mode === 'choice') round.options = this.pickOptions(this.byId.get(round.trackId!)!)
    for (const p of this.present()) {
      round.entries[p.id] = { status: 'playing', stage: 0, guesses: [], pick: null, points: 0, ms: null }
    }
    // Look up the following song now so the reveal can hand it to devices early
    const { gameId } = s
    this.findNextSong().then(() => {
      if (s.gameId === gameId && s.next) this.commit()
    })
  }

  private pickOptions(answer: Track): string[] {
    const options = [answer]
    const titles = new Set([normalizeTitle(answer.name)])
    for (const t of shuffle(this.tracks)) {
      if (options.length === CHOICE_OPTIONS) break
      const title = normalizeTitle(t.name)
      if (titles.has(title)) continue
      titles.add(title)
      options.push(t)
    }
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
      const entries = this.present().flatMap((p) => round.entries[p.id] ?? [])
      if (entries.length && entries.every((e) => e.status !== 'playing')) this.endRound()
    }
  }

  private endRound() {
    const s = this.state
    const round = s.round!
    s.phase = 'reveal'
    s.deadline = Date.now() + REVEAL_MS
    for (const [id, entry] of Object.entries(round.entries)) {
      if (entry.status === 'playing') entry.status = 'failed'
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
      ? 'Couldn’t find audio for these songs. Try another playlist, or try again in a few minutes.'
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

    const entry = round.entries[player.id]
    const now = Date.now()
    if (s.phase !== 'playing' || entry?.status !== 'playing' || now < round.startsAt!) return
    const answer = this.byId.get(round.trackId!)!
    const finish = (status: 'correct' | 'failed', points = 0) => {
      entry.status = status
      entry.points = points
      entry.ms = now - round.startsAt!
    }

    if (msg.type === 'pick') {
      if (s.settings.mode !== 'choice' || !round.options?.includes(msg.trackId)) return
      entry.pick = msg.trackId
      const correct = msg.trackId === answer.id
      finish(correct ? 'correct' : 'failed', correct ? choicePoints(now - round.startsAt!, s.settings.seconds * 1000) : 0)
    } else {
      if (s.settings.mode !== 'type') return
      if (msg.type === 'giveUp') {
        finish('failed')
      } else if (msg.type === 'skip') {
        if (!Number.isInteger(msg.to) || msg.to <= entry.stage || msg.to > STAGES.length) return
        while (entry.stage < msg.to) {
          entry.guesses.push({ kind: 'skip' })
          entry.stage++
        }
      } else {
        const track = this.byId.get(msg.trackId)
        if (!track) return
        if (sameSong(track, answer)) {
          entry.guesses.push({ kind: 'correct', trackId: track.id })
          finish('correct', POINTS[entry.stage])
        } else {
          entry.guesses.push({ kind: 'wrong', trackId: track.id })
          entry.stage++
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
    const you = round?.entries[playerId]
    return {
      code: s.code,
      you: playerId,
      hostId: s.hostId,
      settings: s.settings,
      playlist: s.playlist,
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
          done: !!entry && entry.status !== 'playing',
          result: revealed && entry ? { correct: entry.status === 'correct', points: entry.points, ms: entry.ms } : undefined,
        }
      }),
      round: round && {
        number: round.number,
        total: s.totalRounds,
        previewUrl: round.previewUrl,
        startsAt: round.startsAt,
        endsAt: round.endsAt,
        options: round.options?.map((id) => publicTrack(this.byId.get(id)!)) ?? null,
        you: you
          ? { status: you.status, stage: you.stage, guesses: you.guesses.map((g) => this.guessView(g)), pick: you.pick, points: you.points }
          : null,
        answer: revealed && round.trackId ? this.byId.get(round.trackId)! : null,
        nextAt: revealed ? s.deadline : null,
        preloadUrl: revealed && round.number < s.totalRounds ? (s.next?.previewUrl ?? null) : null,
      },
    }
  }

  private guessView(g: Entry['guesses'][number]): GuessResult {
    return g.kind === 'skip' ? g : { kind: g.kind, track: publicTrack(this.byId.get(g.trackId)!) }
  }

  private sendTracks(conn: RoomConnection) {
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
