import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  COUNTDOWN_MS,
  EMPTY_ROOM_TTL_MS,
  HOST_GRACE_MS,
  READY_TIMEOUT_MS,
  RECONNECT_GRACE_MS,
  REVEAL_MS,
  Room,
  newRoomState,
  type RoomConnection,
  type RoomState,
} from '../server/rooms/room'
import type { GameData, Track } from '../shared/types/game'
import type { ClientMessage, RoomView, ServerMessage } from '../shared/types/room'
import { CLOSE_FULL, CLOSE_KICKED, CLOSE_REPLACED, MAX_PLAYERS } from '../shared/utils/room'

const tracks: Track[] = Array.from({ length: 8 }, (_, i) => ({ id: `t${i}`, name: `Song ${i}`, artists: [`Artist ${i}`] }))
const playlist: GameData = { title: 'Mix', type: 'playlist', tracks }

class Client implements RoomConnection {
  playerId: string | null = null
  closed: number | null = null
  view!: RoomView
  tracks: Track[] | null = null
  errors: string[] = []
  constructor(private h: Harness, readonly token: string) {}
  send(data: string) {
    const msg = JSON.parse(data) as ServerMessage
    if (msg.type === 'view') this.view = msg.view
    if (msg.type === 'tracks') this.tracks = msg.tracks
    if (msg.type === 'error') this.errors.push(msg.message)
  }
  close(code: number) {
    this.closed = code
    this.h.conns.delete(this)
  }
  async say(msg: ClientMessage) {
    await this.h.room.onMessage(this, JSON.stringify(msg))
  }
  drop() {
    this.h.conns.delete(this)
    this.h.room.onClose(this)
  }
  get me() {
    return this.view.players.find((p) => p.id === this.view.you)!
  }
}

class Harness {
  conns = new Set<Client>()
  saved!: RoomState
  savedTracks: Track[] = []
  destroyed = false
  noPreview = new Set<string>()
  private timer: ReturnType<typeof setTimeout> | undefined
  room = this.open(newRoomState('ABCDEF'), [])

  open(state: RoomState, list: Track[]) {
    const room: Room = new Room(state, list, {
      connections: () => [...this.conns],
      save: (s) => (this.saved = structuredClone(s)),
      saveTracks: (t) => (this.savedTracks = t),
      setAlarm: (at) => {
        clearTimeout(this.timer)
        if (at !== null) this.timer = setTimeout(() => this.room.onAlarm(), Math.max(0, at - Date.now()))
      },
      destroy: () => (this.destroyed = true),
      findPreview: async (t) => (this.noPreview.has(t.id) ? null : `https://x.dzcdn.net/${t.id}.mp3`),
    })
    return room
  }
  /** What happens when Cloudflare evicts the object and rebuilds it from storage. */
  restart() {
    this.room = this.open(this.saved, this.savedTracks)
    this.room.resume()
  }
  async join(name: string, token = `token-${name}-0123456789`) {
    const c = new Client(this, token)
    this.conns.add(c)
    await c.say({ type: 'join', token, name })
    return c
  }
  get answer() {
    return this.saved.round!.trackId!
  }
}

let h: Harness
beforeEach(() => {
  vi.useFakeTimers()
  h = new Harness()
})
afterEach(() => vi.useRealTimers())

const wrong = () => tracks.find((t) => t.id !== h.answer)!.id

async function startGame(host: Client, patch: Partial<RoomView['settings']>, others: Client[] = []) {
  h.room.setPlaylist(host.token, playlist)
  await host.say({ type: 'settings', patch })
  await start(host)
  await allReady([host, ...others])
}
/** Everyone presses ready, then the host starts. */
async function start(host: Client) {
  for (const c of h.conns) if (c !== host) await c.say({ type: 'lobbyReady', ready: true })
  await host.say({ type: 'start' })
}
async function allReady(clients: Client[]) {
  await vi.advanceTimersByTimeAsync(0)
  for (const c of clients) await c.say({ type: 'ready', round: c.view.round!.number })
  await vi.advanceTimersByTimeAsync(COUNTDOWN_MS)
}

describe('lobby', () => {
  it('makes the first player host and ignores settings from others', async () => {
    const [a, b] = [await h.join('Ann'), await h.join('Ann', 'another-token-0123456789')]
    expect(a.view.hostId).toBe(a.view.you)
    expect(a.view.players.map((p) => p.name)).toEqual(['Ann', 'Ann 2'])
    await b.say({ type: 'settings', patch: { mode: 'choice' } })
    expect(a.view.settings.mode).toBe('type')
    expect(h.room.setPlaylist(b.token, playlist)).toBe('forbidden')
    await a.say({ type: 'settings', patch: { mode: 'choice', rounds: 7, seconds: 9999 } })
    expect(b.view.settings).toMatchObject({ mode: 'choice', rounds: 10, seconds: 20 })
  })

  it('never sends player tokens', async () => {
    const a = await h.join('Ann')
    await h.join('Bob')
    expect(JSON.stringify(a.view)).not.toContain('token')
  })

  it('refuses to start without a usable playlist', async () => {
    const a = await h.join('Ann')
    await a.say({ type: 'start' })
    h.room.setPlaylist(a.token, { ...playlist, tracks: tracks.slice(0, 3) })
    await a.say({ type: 'settings', patch: { mode: 'choice' } })
    await a.say({ type: 'start' })
    expect(a.errors).toHaveLength(2)
    expect(a.view.phase).toBe('lobby')
  })

  it('caps the number of players', async () => {
    for (let i = 0; i < MAX_PLAYERS; i++) await h.join(`P${i}`)
    expect((await h.join('Late')).closed).toBe(CLOSE_FULL)
  })
})

describe('ready and kick', () => {
  it('only starts once everyone here is ready, and asks again for the next game', async () => {
    const [a, b, c] = [await h.join('Ann'), await h.join('Bob'), await h.join('Cat')]
    h.room.setPlaylist(a.token, playlist)
    await b.say({ type: 'lobbyReady', ready: true })
    await a.say({ type: 'start' })
    expect(a.view.phase).toBe('lobby')
    expect(a.errors).toHaveLength(1)
    expect(a.view.players.map((p) => p.ready)).toEqual([false, true, false])

    await b.say({ type: 'lobbyReady', ready: false })
    c.drop() // someone who left can't hold up the game
    await a.say({ type: 'start' })
    expect(a.view.phase).toBe('lobby')
    await b.say({ type: 'lobbyReady', ready: true })
    await a.say({ type: 'start' })
    expect(a.view.phase).not.toBe('lobby')

    await a.say({ type: 'lobby' })
    expect(b.me.ready).toBe(false)
  })

  it('lets only the host kick, and keeps kicked players out', async () => {
    const [a, b, c] = [await h.join('Ann'), await h.join('Bob'), await h.join('Cat')]
    await b.say({ type: 'kick', playerId: c.view.you })
    await a.say({ type: 'kick', playerId: a.view.you })
    expect(a.view.players).toHaveLength(3)

    await a.say({ type: 'kick', playerId: b.view.you })
    expect(b.closed).toBe(CLOSE_KICKED)
    expect(c.view.players.map((p) => p.name)).toEqual(['Ann', 'Cat'])
    h.restart()
    expect((await h.join('Bob', b.token)).closed).toBe(CLOSE_KICKED)
    expect(a.view.players).toHaveLength(2)
  })

  it('does not kick during a game', async () => {
    const [a, b] = [await h.join('Ann'), await h.join('Bob')]
    await startGame(a, {}, [b])
    await a.say({ type: 'kick', playerId: b.view.you })
    expect(b.closed).toBeNull()
  })

  it('opens rooms saved before ready and kick existed', async () => {
    const [a, b] = [await h.join('Ann'), await h.join('Bob')]
    const old = h.saved as unknown as { kicked?: string[]; players: { ready?: boolean }[] }
    delete old.kicked
    for (const p of old.players) delete p.ready
    h.restart()
    await a.say({ type: 'kick', playerId: b.view.you })
    expect(b.closed).toBe(CLOSE_KICKED)
    expect(a.me.ready).toBe(false)
  })
})

describe('multiple choice', () => {
  it('scores by speed, locks out wrong picks and hides the answer until the end', async () => {
    const [a, b, c] = [await h.join('Ann'), await h.join('Bob'), await h.join('Cat')]
    await startGame(a, { mode: 'choice', seconds: 20 }, [b, c])
    const options = a.view.round!.options!
    expect(options).toHaveLength(4)
    expect(new Set(options.map((o) => o.id)).size).toBe(4)
    expect(options.map((o) => o.id)).toContain(h.answer)
    expect(a.view.round!.answer).toBeNull()

    await a.say({ type: 'pick', round: 1, trackId: h.answer })
    expect(a.view.round!.you).toMatchObject({ status: 'correct', points: 1000 })
    expect(b.view.players[0]).toEqual({ id: a.view.you, name: 'Ann', connected: true, ready: false, inRound: true, done: true, score: 0 })

    await c.say({ type: 'pick', round: 1, trackId: options.find((o) => o.id !== h.answer)!.id })
    await c.say({ type: 'pick', round: 1, trackId: h.answer })
    expect(c.view.round!.you!.status).toBe('failed')

    await vi.advanceTimersByTimeAsync(10_000)
    await b.say({ type: 'pick', round: 1, trackId: h.answer })
    expect(a.view.phase).toBe('reveal')
    expect(a.view.players.map((p) => p.score)).toEqual([1000, 600, 0])
    expect(a.view.round!.answer!.id).toBe(h.answer)
  })

  it('ignores answers before the song starts and from another round', async () => {
    const a = await h.join('Ann')
    h.room.setPlaylist(a.token, playlist)
    await a.say({ type: 'settings', patch: { mode: 'choice' } })
    await a.say({ type: 'start' })
    await vi.advanceTimersByTimeAsync(0)
    await a.say({ type: 'ready', round: 1 })
    await a.say({ type: 'pick', round: 1, trackId: h.answer })
    await vi.advanceTimersByTimeAsync(COUNTDOWN_MS)
    await a.say({ type: 'pick', round: 2, trackId: h.answer })
    expect(a.view.round!.you!.status).toBe('playing')
  })

  it('only waits for the host to load when the host plays the audio', async () => {
    const [a] = [await h.join('Ann'), await h.join('Bob')]
    await startGame(a, { mode: 'choice', audio: 'host' })
    expect(a.view.phase).toBe('playing')
  })
})

describe('typing', () => {
  it('moves through clips at your own pace and scores by clip', async () => {
    const [a, b] = [await h.join('Ann'), await h.join('Bob')]
    await startGame(a, { mode: 'type' }, [b])
    expect(b.tracks).toHaveLength(8)
    await a.say({ type: 'guess', round: 1, trackId: wrong() })
    await a.say({ type: 'skip', round: 1, to: 3 })
    expect(a.view.round!.you!.guesses.map((g) => g.kind)).toEqual(['wrong', 'skip', 'skip'])
    expect(b.view.round!.you!.stage).toBe(0)
    await a.say({ type: 'guess', round: 1, trackId: h.answer })
    expect(a.view.round!.you).toMatchObject({ status: 'correct', points: 3 })
    expect(a.view.phase).toBe('playing')
    await b.say({ type: 'skip', round: 1, to: 6 })
    expect(b.view.round!.you).toMatchObject({ status: 'failed', stage: 5 })
    expect(a.view.phase).toBe('reveal')
  })

  it('ends the round when time runs out', async () => {
    const a = await h.join('Ann')
    await startGame(a, { mode: 'type', seconds: 30 })
    await vi.advanceTimersByTimeAsync(30_500)
    expect(a.view.phase).toBe('reveal')
    expect(a.me.result).toMatchObject({ correct: false, points: 0 })
  })
})

describe('game flow', () => {
  it('skips songs without audio, never repeats one, and finishes', async () => {
    h.noPreview = new Set(['t0', 't1', 't2'])
    const a = await h.join('Ann')
    h.room.setPlaylist(a.token, playlist)
    await a.say({ type: 'settings', patch: { rounds: 10 } })
    await a.say({ type: 'start' })
    const seen: string[] = []
    for (let i = 0; i < 5; i++) {
      await allReady([a])
      seen.push(h.answer)
      await a.say({ type: 'giveUp', round: a.view.round!.number })
      expect(a.view.phase).toBe('reveal')
      await vi.advanceTimersByTimeAsync(REVEAL_MS)
    }
    await vi.advanceTimersByTimeAsync(0)
    expect(seen.sort()).toEqual(['t3', 't4', 't5', 't6', 't7'])
    expect(a.view.phase).toBe('finished')
    await a.say({ type: 'lobby' })
    expect(a.view).toMatchObject({ phase: 'lobby', playlist: { count: 8 } })
  })

  it('plays the whole playlist, not counting songs without audio', async () => {
    h.noPreview = new Set(['t2', 't5'])
    const a = await h.join('Ann')
    h.room.setPlaylist(a.token, playlist)
    await a.say({ type: 'settings', patch: { rounds: 'all' } })
    await a.say({ type: 'start' })
    let rounds = 0
    while (a.view.phase !== 'finished' && rounds < 10) {
      await allReady([a])
      rounds++
      await a.say({ type: 'giveUp', round: a.view.round!.number })
      if (rounds === 6) expect(a.view.round).toMatchObject({ number: 6, total: 6 })
      await a.say({ type: 'next' })
    }
    expect(rounds).toBe(6)
    expect(a.errors).toEqual([])
  })

  it('starts without devices that never load, and lets late joiners in next round', async () => {
    const [a, b] = [await h.join('Ann'), await h.join('Bob')]
    h.room.setPlaylist(a.token, playlist)
    await start(a)
    await vi.advanceTimersByTimeAsync(0)
    await a.say({ type: 'ready', round: 1 })
    expect(a.view.phase).toBe('loading')
    await vi.advanceTimersByTimeAsync(READY_TIMEOUT_MS + COUNTDOWN_MS)
    expect(b.view.phase).toBe('playing')
    const c = await h.join('Cat')
    expect(c.view.round!.you).toBeNull()
    await a.say({ type: 'giveUp', round: 1 })
    await b.say({ type: 'giveUp', round: 1 })
    await a.say({ type: 'next' })
    await allReady([a, b, c])
    expect(c.view.round!.you!.status).toBe('playing')
  })

  it('gives someone who drops a moment to come back, then moves on', async () => {
    const [a, b] = [await h.join('Ann'), await h.join('Bob')]
    await startGame(a, {}, [b])
    await a.say({ type: 'giveUp', round: 1 })
    b.drop()
    await vi.advanceTimersByTimeAsync(RECONNECT_GRACE_MS - 1)
    const b2 = await h.join('Bob', b.token)
    await vi.advanceTimersByTimeAsync(RECONNECT_GRACE_MS)
    expect(b2.view.phase).toBe('playing')
    expect(b2.view.round!.you!.status).toBe('playing')
    b2.drop()
    expect(a.view.phase).toBe('playing')
    await vi.advanceTimersByTimeAsync(RECONNECT_GRACE_MS)
    expect(a.view.phase).toBe('reveal')
  })

  it('keeps your place if you refresh while a song is loading', async () => {
    const [a, b] = [await h.join('Ann'), await h.join('Bob')]
    h.room.setPlaylist(a.token, playlist)
    await start(a)
    b.drop()
    await a.say({ type: 'ready', round: 1 })
    expect(a.view.phase).toBe('loading')
    const b2 = await h.join('Bob', b.token)
    await b2.say({ type: 'ready', round: 1 })
    expect(b2.view.round!.you).not.toBeNull()
  })

  it('says so when no audio can be found, instead of silently ending', async () => {
    h.noPreview = new Set(tracks.map((t) => t.id))
    const a = await h.join('Ann')
    h.room.setPlaylist(a.token, playlist)
    await a.say({ type: 'start' })
    expect(a.view.phase).toBe('lobby')
    expect(a.errors[0]).toMatch(/find audio/)
  })

  it('drops a lookup from an abandoned game', async () => {
    const a = await h.join('Ann')
    h.room.setPlaylist(a.token, playlist)
    const pending = a.say({ type: 'start' })
    await a.say({ type: 'lobby' })
    await pending
    expect(a.view.phase).toBe('lobby')
    expect(a.view.round).toBeNull()
  })
})

describe('connections', () => {
  it('keeps your score when you reconnect and replaces the old tab', async () => {
    const [a, b] = [await h.join('Ann'), await h.join('Bob')]
    await startGame(a, {}, [b])
    await b.say({ type: 'guess', round: 1, trackId: h.answer })
    await a.say({ type: 'giveUp', round: 1 })
    const b2 = await h.join('ignored', b.token)
    expect(b.closed).toBe(CLOSE_REPLACED)
    h.room.onClose(b)
    expect(b2.me).toMatchObject({ name: 'Bob', score: 6, connected: true })
  })

  it('hands over the host after a grace period and gives it back on return', async () => {
    const [a, b] = [await h.join('Ann'), await h.join('Bob')]
    a.drop()
    await vi.advanceTimersByTimeAsync(HOST_GRACE_MS - 1)
    expect(b.view.hostId).toBe(a.view.you)
    await vi.advanceTimersByTimeAsync(1)
    expect(b.view.hostId).toBe(b.view.you)
    const a2 = await h.join('Ann', a.token)
    expect(b.view.hostId).toBe(a2.view.you)
    await a2.say({ type: 'leave' })
    expect(b.view.hostId).toBe(b.view.you)
    expect(b.view.players).toHaveLength(1)
  })

  it('pauses while empty, resumes on return, and expires', async () => {
    const a = await h.join('Ann')
    await startGame(a, {})
    a.drop()
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(h.saved.round!.number).toBe(1)
    const a2 = await h.join('Ann', a.token)
    await vi.advanceTimersByTimeAsync(2000)
    expect(a2.view.round!.number).toBe(2)
    a2.drop()
    await vi.advanceTimersByTimeAsync(EMPTY_ROOM_TTL_MS)
    expect(h.destroyed).toBe(true)
  })

  it('survives being rebuilt from storage mid-round', async () => {
    const [a, b] = [await h.join('Ann'), await h.join('Bob')]
    await startGame(a, { mode: 'choice' }, [b])
    h.restart()
    await a.say({ type: 'pick', round: 1, trackId: h.answer })
    await b.say({ type: 'pick', round: 1, trackId: h.answer })
    expect(a.view.phase).toBe('reveal')
    expect(b.me.score).toBe(1000)
    await vi.advanceTimersByTimeAsync(REVEAL_MS)
    expect(a.view.round!.number).toBe(2)
  })
})
