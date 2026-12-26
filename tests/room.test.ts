import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  COUNTDOWN_MS,
  EMPTY_ROOM_TTL_MS,
  HOST_GRACE_MS,
  MAX_GUESSES,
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
import { limitPerArtist } from '../shared/utils/hits'
import { normalizeTitle, sameSong } from '../shared/utils/normalize'
import { CLOSE_FULL, CLOSE_KICKED, CLOSE_REPLACED, MAX_PLAYERS, parseSong } from '../shared/utils/room'

const tracks: Track[] = Array.from({ length: 8 }, (_, i) => ({ id: `t${i}`, name: `Song ${i}`, artists: [`Artist ${i}`] }))
const playlist: GameData = { title: 'Mix', type: 'playlist', tracks }

/** A song as the song search returns it. */
const song = (n: number, name = `Pick ${n}`): Track => ({ id: `dz${n}`, name, artists: [`Singer ${n}`] })

/** Two hits by each artist, biggest first. Easy is the first 60. */
const hitSongs: Track[] = Array.from({ length: 400 }, (_, i) => ({ id: `dz${5000 + i}`, name: `Hit ${i}`, artists: [`Star ${i >> 1}`] }))
const easyHits = hitSongs.slice(0, 60)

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
  decoys: Track[] = Array.from({ length: 6 }, (_, i) => song(900 + i, `Decoy ${i}`))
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
      hits: {
        list: (difficulty) => (difficulty === 'easy' ? easyHits : hitSongs),
        get: (id) => hitSongs.find((t) => t.id === id),
      },
      findPreview: async (t) => (this.noPreview.has(t.id) ? null : `https://x.dzcdn.net/${t.id}.mp3`),
      findDecoys: async () => this.decoys,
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

async function loadPlaylist(host: Client) {
  await host.say({ type: 'settings', patch: { source: 'link' } })
  h.room.setPlaylist(host.token, playlist)
}
async function startGame(host: Client, patch: Partial<RoomView['settings']>, others: Client[] = []) {
  await loadPlaylist(host)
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
    await a.say({ type: 'settings', patch: { source: 'link' } })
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
    await loadPlaylist(a)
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
    expect(b.view.players[0]).toEqual({ id: a.view.you, name: 'Ann', connected: true, ready: false, songs: 0, picked: false, inRound: true, done: true, score: 0 })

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
    await loadPlaylist(a)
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

describe('typing with music on the host only', () => {
  const settings = { mode: 'type', audio: 'host', seconds: 20 } as const

  it('plays for everyone at once: scores by speed, and wrong guesses only cost time', async () => {
    const [a, b] = [await h.join('Ann'), await h.join('Bob')]
    await startGame(a, settings) // only the host's device has to load the song
    expect(a.view.phase).toBe('playing')
    expect(b.tracks).toHaveLength(8)
    await a.say({ type: 'guess', round: 1, trackId: h.answer })
    expect(a.view.round!.you).toMatchObject({ status: 'correct', points: 1000 })

    await b.say({ type: 'skip', round: 1, to: 1 }) // there are no clips to skip
    for (let i = 0; i < 7; i++) await b.say({ type: 'guess', round: 1, trackId: wrong() })
    expect(b.view.round!.you).toMatchObject({ status: 'playing', stage: 0 })
    expect(b.view.round!.you!.guesses).toHaveLength(7)
    await vi.advanceTimersByTimeAsync(10_000)
    await b.say({ type: 'guess', round: 1, trackId: h.answer })
    expect(b.view.phase).toBe('reveal')
    expect(b.view.players.map((p) => p.score)).toEqual([1000, 600])
  })

  it('ends when time runs out, or for anyone trying every song', async () => {
    const [a, b] = [await h.join('Ann'), await h.join('Bob')]
    await startGame(a, settings)
    for (let i = 0; i < MAX_GUESSES; i++) await b.say({ type: 'guess', round: 1, trackId: wrong() })
    expect(b.view.round!.you!.status).toBe('failed')
    expect(a.view.phase).toBe('playing')
    await vi.advanceTimersByTimeAsync(20_500)
    expect(a.view.phase).toBe('reveal')
  })
})

describe('time per song', () => {
  it('offers times that suit how the song plays', async () => {
    const a = await h.join('Ann')
    const set = async (patch: Partial<RoomView['settings']>) => {
      await a.say({ type: 'settings', patch })
      return a.view.settings.seconds
    }
    expect(await set({ seconds: 20 })).toBe(20)
    expect(await set({ seconds: 90 })).toBe(90)
    expect(await set({ seconds: 120 })).toBe(90)
    expect(await set({ audio: 'host' })).toBe(30)
    expect(await set({ seconds: 60 })).toBe(30) // longer than the preview
    expect(await set({ seconds: 10 })).toBe(10)
    expect(await set({ mode: 'choice' })).toBe(20)
    expect(await set({ mode: 'type', audio: 'everyone' })).toBe(60)
  })

  it('replaces a time that is no longer offered in a saved room', async () => {
    const a = await h.join('Ann')
    h.saved.settings.seconds = 120
    h.restart()
    expect(a.view.settings.seconds).toBe(60)
  })
})

describe('game flow', () => {
  it('skips songs without audio, never repeats one, and finishes', async () => {
    h.noPreview = new Set(['t0', 't1', 't2'])
    const a = await h.join('Ann')
    await loadPlaylist(a)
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
    await loadPlaylist(a)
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
    await loadPlaylist(a)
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
    await loadPlaylist(a)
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
    await loadPlaylist(a)
    await a.say({ type: 'start' })
    expect(a.view.phase).toBe('lobby')
    expect(a.errors[0]).toMatch(/find audio/)
  })

  it('drops a lookup from an abandoned game', async () => {
    const a = await h.join('Ann')
    await loadPlaylist(a)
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

describe('hits', () => {
  it('starts without a playlist, using songs of the chosen difficulty', async () => {
    const a = await h.join('Ann')
    expect(a.view.playlist).toMatchObject({ type: 'hits', count: 400 })
    await a.say({ type: 'settings', patch: { difficulty: 'easy', mode: 'choice', rounds: 5 } })
    expect(a.view.playlist).toEqual({ title: 'Easy hits', type: 'hits', count: 60 })
    await a.say({ type: 'settings', patch: { difficulty: 'nope' as never } })
    expect(a.view.settings.difficulty).toBe('easy')

    await start(a)
    for (let n = 1; n <= 5; n++) {
      await allReady([a])
      expect(a.view.round!.total).toBe(5)
      expect(easyHits.map((t) => t.id)).toContain(h.answer)
      expect(easyHits).toEqual(expect.arrayContaining(a.view.round!.options!))
      await a.say({ type: 'pick', round: n, trackId: h.answer })
      expect(a.view.round!.answer!.id).toBe(h.answer)
      await a.say({ type: 'next' })
    }
    expect(a.view.phase).toBe('finished')
  })

  it('accepts typed guesses from the list, and does not send the list to players', async () => {
    const a = await h.join('Ann')
    await a.say({ type: 'settings', patch: { mode: 'type' } })
    await start(a)
    await allReady([a])
    expect(a.tracks).toBeNull()
    await a.say({ type: 'guess', round: 1, trackId: hitSongs.find((t) => t.id !== h.answer)!.id })
    expect(a.view.round!.you).toMatchObject({ status: 'playing', stage: 1 })
    await a.say({ type: 'guess', round: 1, trackId: h.answer })
    expect(a.view.round!.you!.status).toBe('correct')
  })

  it('has no "all songs" option', async () => {
    const a = await h.join('Ann')
    await a.say({ type: 'settings', patch: { source: 'link', rounds: 'all' } })
    expect(a.view.settings.rounds).toBe('all')
    await a.say({ type: 'settings', patch: { source: 'hits' } })
    expect(a.view.settings.rounds).toBe(30)
    await a.say({ type: 'settings', patch: { rounds: 'all' } })
    expect(a.view.settings.rounds).toBe(30)
  })

  it('keeps the saved queue short, and does not repeat songs in the next game', async () => {
    const a = await h.join('Ann')
    await a.say({ type: 'settings', patch: { difficulty: 'easy', rounds: 5 } })
    const heard = new Set<string>()
    for (let game = 0; game < 6; game++) {
      await start(a)
      for (let n = 1; n <= 5; n++) {
        await allReady([a])
        expect(h.saved.queue.length).toBeLessThan(30)
        expect(heard).not.toContain(h.answer)
        heard.add(h.answer)
        await a.say({ type: 'giveUp', round: n })
        await a.say({ type: 'next' })
      }
      await a.say({ type: 'lobby' })
    }
  })

  it('survives being rebuilt from storage mid-round', async () => {
    const a = await h.join('Ann')
    await a.say({ type: 'settings', patch: { mode: 'choice' } })
    await start(a)
    await allReady([a])
    h.restart()
    await a.say({ type: 'pick', round: 1, trackId: h.answer })
    expect(a.me.score).toBeGreaterThan(0)
  })

  it('does not use up added songs that were heard as hits before', async () => {
    const a = await h.join('Ann')
    const b = await h.join('Bob')
    await a.say({ type: 'settings', patch: { rounds: 5 } })
    await start(a)
    await allReady([a, b])
    const heard = hitSongs.find((t) => t.id === h.answer)!
    await a.say({ type: 'lobby' })
    await a.say({ type: 'settings', patch: { source: 'shared' } })
    await b.say({ type: 'addSong', track: heard })
    await a.say({ type: 'addSong', track: song(1) })
    h.noPreview.add('dz1').add(heard.id)
    await start(a)
    await vi.advanceTimersByTimeAsync(0)
    expect(a.view.phase).toBe('lobby')
    expect(b.view.songs).toEqual([heard])
  })

  it('moves songs past an artist’s limit to the end', () => {
    const by = (id: string, artist: string): Track => ({ id, name: id, artists: [artist] })
    const list = [by('1', 'A'), by('2', 'A'), by('3', 'A'), by('4', 'B')]
    expect(limitPerArtist(list, 2).map((t) => t.id)).toEqual(['1', '2', '4', '3'])
  })
})

describe('shared songs', () => {
  /** Each client adds their songs, then the game starts and reaches the first song. */
  async function startShared(picks: [Client, Track[]][], patch: Partial<RoomView['settings']> = {}) {
    const [host] = picks[0]!
    await host.say({ type: 'settings', patch: { source: 'shared', ...patch } })
    for (const [c, songs] of picks) for (const track of songs) await c.say({ type: 'addSong', track })
    await start(host)
    await allReady(picks.map(([c]) => c))
  }
  const answerTrack = () => h.saved.submissions.find((x) => x.track.id === h.answer)!.track
  const guess = (c: Client, track: Track) => c.say({ type: 'guess', round: c.view.round!.number, trackId: track.id, track })

  it('collects songs up to the limit and keeps them secret', async () => {
    const [a, b] = [await h.join('Ann'), await h.join('Bob')]
    await a.say({ type: 'addSong', track: song(1) }) // not a shared game yet
    await a.say({ type: 'settings', patch: { source: 'shared', songsEach: 3 } })
    for (const n of [1, 1, 2, 3, 4]) await a.say({ type: 'addSong', track: song(n) })
    expect(a.view.songs.map((t) => t.id)).toEqual(['dz1', 'dz2', 'dz3'])
    expect(a.errors).toHaveLength(2)
    expect(b.view.songs).toEqual([])
    expect(b.view.players.map((p) => p.songs)).toEqual([3, 0])
    expect(JSON.stringify(b.view)).not.toContain('Pick')

    await b.say({ type: 'removeSong', trackId: 'dz1' }) // someone else's
    await a.say({ type: 'removeSong', trackId: 'dz2' })
    expect(a.view.songs.map((t) => t.id)).toEqual(['dz1', 'dz3'])
  })

  it('needs songs, and someone else to guess them', async () => {
    const a = await h.join('Ann')
    await a.say({ type: 'settings', patch: { source: 'shared' } })
    await a.say({ type: 'start' })
    await a.say({ type: 'addSong', track: song(1) })
    await a.say({ type: 'start' })
    expect(a.errors).toHaveLength(2)
    expect(a.view.phase).toBe('lobby')
  })

  it('lets everyone guess except whoever picked the song', async () => {
    const [a, b, c] = [await h.join('Ann'), await h.join('Bob'), await h.join('Cat')]
    await startShared([[a, [song(1)]], [b, [song(2)]], [c, [song(3)]]])
    expect(a.view.round!.total).toBe(3)
    for (let i = 0; i < 3; i++) {
      const picker = [a, b, c].find((x) => x.me.picked)!
      const others = [a, b, c].filter((x) => x !== picker)
      expect(others[0]!.view.round!.pickedBy).toEqual([picker.me.name])
      expect(picker.view.round!.you).toBeNull()
      await guess(picker, answerTrack())
      expect(picker.me.done).toBe(false)

      await guess(others[0]!, song(500, 'Some other song'))
      expect(others[0]!.view.round!.you!.guesses).toEqual([{ kind: 'wrong', track: song(500, 'Some other song') }])
      for (const o of others) await guess(o, answerTrack())
      expect(a.view.phase).toBe('reveal') // didn't wait for the picker
      await a.say({ type: 'next' })
      if (i < 2) await allReady([a, b, c])
    }
    expect(a.view.phase).toBe('finished')
    expect(a.view.players.reduce((sum, p) => sum + p.score, 0)).toBe(3 * (5 + 6))
    expect(a.tracks).toBeNull() // the search never gives away the playlist
  })

  it('plays a song several people picked once, with all of them sitting out', async () => {
    const [a, b, c] = [await h.join('Ann'), await h.join('Bob'), await h.join('Cat')]
    const live = { ...song(1), id: 'dz11', name: 'Pick 1 (Live)' }
    await startShared([[a, [song(1)]], [b, [live]], [c, []]])
    expect(c.view.round).toMatchObject({ total: 1, pickedBy: ['Ann', 'Bob'] })
    expect([a, b, c].map((x) => !!x.view.round!.you)).toEqual([false, false, true])
    await guess(c, live)
    expect(c.view.round!.you!.status).toBe('correct')
  })

  it('goes straight to the reveal when everyone picked the song', async () => {
    const [a, b] = [await h.join('Ann'), await h.join('Bob')]
    await startShared([[a, [song(1)]], [b, [song(1)]]])
    expect(a.view.phase).toBe('reveal')
    expect(a.view.round!.startsAt).toBeLessThanOrEqual(Date.now())
    await vi.advanceTimersByTimeAsync(REVEAL_MS)
    expect(a.view.phase).toBe('finished')
  })

  it('moves on when only the picker is left', async () => {
    const [a, b] = [await h.join('Ann'), await h.join('Bob')]
    await startShared([[a, [song(1)]], [b, []]])
    b.drop()
    await vi.advanceTimersByTimeAsync(RECONNECT_GRACE_MS)
    expect(a.view.phase).toBe('reveal')
  })

  it('uses outside songs as wrong options, so the rest of the playlist stays hidden', async () => {
    const [a, b] = [await h.join('Ann'), await h.join('Bob')]
    await startShared([[a, [song(1), song(2)]], [b, [song(3)]]], { mode: 'choice' })
    const names = a.view.round!.options!.map((o) => o.name)
    expect(names).toHaveLength(4)
    expect(names.filter((n) => n.startsWith('Decoy'))).toHaveLength(3)
    const guesser = a.me.picked ? b : a
    h.restart()
    await guesser.say({ type: 'pick', round: 1, trackId: h.answer })
    expect(guesser.view.round!.you!.status).toBe('correct')
    expect(a.view.phase).toBe('reveal')
  })

  it('falls back to the playlist for options when no others can be found', async () => {
    h.decoys = []
    const [a, b] = [await h.join('Ann'), await h.join('Bob')]
    await startShared([[a, [song(1), song(2)]], [b, [song(3)]]], { mode: 'choice' })
    expect(a.view.round!.options).toHaveLength(3)
  })

  it('keeps used songs out of the next game but saves unplayed ones', async () => {
    const [a, b] = [await h.join('Ann'), await h.join('Bob')]
    await startShared([[a, [song(1)]], [b, [song(2)]]])
    const heard = h.answer
    await a.say({ type: 'lobby' })
    expect([...a.view.songs, ...b.view.songs].map((t) => t.id)).toEqual(['dz1', 'dz2'].filter((id) => id !== heard))
  })

  it('recognizes a picker who leaves and comes back mid-game', async () => {
    const [a, b, c] = [await h.join('Ann'), await h.join('Bob'), await h.join('Cat')]
    await startShared([[a, []], [b, [song(1), song(2)]], [c, []]])
    await b.say({ type: 'leave' })
    const b2 = await h.join('Bob', b.token)
    await a.say({ type: 'giveUp', round: 1 })
    await c.say({ type: 'giveUp', round: 1 })
    await a.say({ type: 'next' })
    await allReady([a, b2, c])
    expect(b2.view.round).toMatchObject({ number: 2, you: null, pickedBy: ['Bob'] })
  })

  it('drops the songs of someone who leaves or is kicked before the game', async () => {
    const [a, b, c] = [await h.join('Ann'), await h.join('Bob'), await h.join('Cat')]
    await a.say({ type: 'settings', patch: { source: 'shared' } })
    for (const [i, x] of [a, b, c].entries()) await x.say({ type: 'addSong', track: song(i) })
    await b.say({ type: 'leave' })
    await a.say({ type: 'kick', playerId: c.view.you })
    expect(h.saved.submissions.map((x) => x.name)).toEqual(['Ann'])
  })

  it('has everyone but the picker type along to the host’s speaker', async () => {
    const [a, b] = [await h.join('Ann'), await h.join('Bob')]
    await startShared([[a, [song(1)]], [b, []]], { audio: 'host' })
    expect(a.view.round!.you).toBeNull()
    await guess(b, song(500))
    expect(b.view.round!.you).toMatchObject({ status: 'playing', stage: 0 })
    await guess(b, answerTrack())
    expect(b.me.score).toBe(1000)
  })

  describe('on one device', () => {
    it('keeps the growing clips even if music was set to the host only', async () => {
      const a = await h.join('Ann')
      await startShared([[a, [song(1)]]], { audio: 'host', place: 'local' })
      expect(a.view.round!.endsAt).toBeNull()
      await guess(a, song(500))
      expect(a.view.round!.you).toMatchObject({ status: 'playing', stage: 1 })
    })

    it('has only the host guess, their own songs included, for a shared score', async () => {
      const [a, b] = [await h.join('Ann'), await h.join('Bob')]
      await startShared([[a, [song(1)]], [b, [song(2)]]], { place: 'local' })
      expect(b.view.phase).toBe('playing') // only waited for the host's device
      for (let i = 0; i < 2; i++) {
        expect(a.view.round).toMatchObject({ endsAt: null, you: { status: 'playing' } })
        expect(b.view.round!.you).toBeNull()
        await guess(b, answerTrack())
        expect(a.view.phase).toBe('playing')
        await vi.advanceTimersByTimeAsync(5 * 60_000) // no time limit
        await guess(a, answerTrack())
        expect(a.view.phase).toBe('reveal')
        await vi.advanceTimersByTimeAsync(5 * 60_000) // nor a rush to the next song
        expect(a.view.round).toMatchObject({ number: i + 1, nextAt: null })
        await a.say({ type: 'next' })
        if (i === 0) await allReady([a])
      }
      expect(b.view).toMatchObject({ phase: 'finished', team: { score: 12, guessed: 2, played: 2 } })
    })

    it('still plays songs from phones that were locked, and credits them', async () => {
      const [a, b] = [await h.join('Ann'), await h.join('Bob')]
      await a.say({ type: 'settings', patch: { source: 'shared', place: 'local' } })
      await b.say({ type: 'addSong', track: song(2) })
      b.drop()
      await a.say({ type: 'start' })
      await allReady([a])
      expect(a.view.round).toMatchObject({ pickedBy: ['Bob'], total: 1 })
    })

    it('does not skip the reveal when a phone reconnects', async () => {
      const [a, b] = [await h.join('Ann'), await h.join('Bob')]
      await startShared([[a, [song(1)]], [b, [song(2)]]], { place: 'local' })
      await a.say({ type: 'giveUp', round: 1 })
      b.drop()
      await h.join('Bob', b.token)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(a.view).toMatchObject({ phase: 'reveal', round: { number: 1 } })
    })

    it('hands the round to the new host if the first one disappears', async () => {
      const [a, b] = [await h.join('Ann'), await h.join('Bob')]
      await startShared([[a, [song(1)]], [b, []]], { place: 'local' })
      await guess(a, song(500))
      a.drop()
      await vi.advanceTimersByTimeAsync(HOST_GRACE_MS)
      expect(b.view.round!.you).toMatchObject({ status: 'playing', stage: 1 })
      await guess(b, answerTrack())
      expect(b.view.team).toEqual({ score: 5, guessed: 1, played: 1 })
    })
  })

  it('rejects malformed songs', () => {
    expect(parseSong(song(1))).toEqual(song(1))
    const duet = { ...song(1), artists: ['Singer 1', 'Guest'] }
    expect(parseSong(duet)).toEqual(duet)
    for (const bad of [null, 'x', { ...song(1), id: 'abc' }, { ...song(1), name: '' }, { ...song(1), name: 'x'.repeat(301) }, { ...song(1), artists: [] }, { ...song(1), artists: ['Singer 1', 5] }]) {
      expect(parseSong(bad)).toBeNull()
    }
    expect(parseSong({ ...song(1), albumArt: 'https://evil.example/x.png' })!.albumArt).toBeUndefined()
  })
})

describe('comparing titles', () => {
  it('ignores versions but tells songs in other scripts apart', () => {
    expect(normalizeTitle('Blinding Lights (Instrumental)')).toBe('blinding lights')
    expect(normalizeTitle('Beyoncé - Déjà Vu')).toBe('beyonce deja vu')
    const bts = (id: string, name: string): Track => ({ id, name, artists: ['BTS'] })
    expect(sameSong(bts('a', '봄날'), bts('b', '피 땀 눈물'))).toBe(false)
    expect(sameSong(bts('a', '봄날'), bts('b', '봄날 (Remix)'))).toBe(true)
  })
})
