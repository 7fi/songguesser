const TOKEN_KEY = 'song-guesser:token'
const ROOM_KEY = 'song-guesser:room'

const PING_INTERVAL = 15_000
const PING_TIMEOUT = 8000
const CLOCK_SAMPLES = 5

function session(key: string, value?: string | null): string | null {
  try {
    if (value === null) sessionStorage.removeItem(key)
    else if (value !== undefined) sessionStorage.setItem(key, value)
    return sessionStorage.getItem(key)
  } catch {
    return null
  }
}

let memoryToken = ''
/** Secret that identifies this tab to rooms, so a refresh or dropped connection keeps your place and score. */
export function playerToken(): string {
  memoryToken ||= session(TOKEN_KEY) ?? ''
  if (!memoryToken) {
    memoryToken = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('')
    session(TOKEN_KEY, memoryToken)
  }
  return memoryToken
}

/** Which room this tab has joined, so a refresh goes straight back in without asking for a name. */
export const joinedRoom = () => session(ROOM_KEY)
export const setJoinedRoom = (code: string | null) => session(ROOM_KEY, code)

export type RoomClient = ReturnType<typeof useRoom>

/** Live connection to a multiplayer room. Reconnects by itself until the room is gone or you leave. */
export function useRoom(code: string) {
  const view = shallowRef<RoomView | null>(null)
  /** Songs to guess from when typing. */
  const tracks = shallowRef<Track[]>([])
  const connected = ref(false)
  /** Set when the connection ended for good. */
  const ended = ref<string | null>(null)
  const error = ref<string | null>(null)
  /** Current server time, ticking for timers. */
  const now = ref(Date.now())

  let ws: WebSocket | null = null
  let name = ''
  let retries = 0
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let pongTimer: ReturnType<typeof setTimeout> | undefined
  // The sample with the quickest round trip gives the best estimate of the server's clock
  let clockOffset = 0
  let bestRoundTrip = Infinity

  function connect(playerName: string) {
    name = playerName
    ended.value = null
    open()
  }

  function open() {
    clearTimeout(retryTimer)
    detach()
    const socket = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/api/rooms/${code}/ws`)
    ws = socket
    socket.onopen = () => {
      send({ type: 'join', token: playerToken(), name })
      bestRoundTrip = Infinity
      for (let i = 0; i < CLOCK_SAMPLES; i++) setTimeout(() => ws === socket && send({ type: 'sync', sent: Date.now() }), i * 120)
    }
    socket.onmessage = (e) => {
      clearTimeout(pongTimer)
      if (e.data !== ROOM_PONG) onMessage(JSON.parse(e.data))
    }
    socket.onclose = (e) => {
      detach()
      if (e.code === CLOSE_NOT_FOUND) return end('This room doesn’t exist, or it has expired.')
      if (e.code === CLOSE_FULL) return end('This room is full.')
      if (e.code === CLOSE_KICKED) return end('The host removed you from this room.')
      if (e.code === CLOSE_REPLACED) return end('You opened this room in another tab.')
      retryTimer = setTimeout(open, Math.min(5000, 400 * 2 ** retries++))
    }
  }

  /** Forget the current socket without triggering a reconnect. */
  function detach() {
    clearTimeout(pongTimer)
    connected.value = false
    if (!ws) return
    ws.onopen = ws.onmessage = ws.onclose = null
    ws.close()
    ws = null
  }

  function end(message: string) {
    ended.value = message
    setJoinedRoom(null)
  }

  function onMessage(msg: ServerMessage) {
    if (msg.type === 'view') {
      retries = 0
      connected.value = true
      error.value = null
      view.value = msg.view
    } else if (msg.type === 'tracks') {
      tracks.value = msg.tracks
    } else if (msg.type === 'error') {
      error.value = msg.message
    } else if (msg.type === 'sync') {
      const roundTrip = Date.now() - msg.sent
      if (roundTrip < bestRoundTrip) {
        bestRoundTrip = roundTrip
        clockOffset = msg.now - (msg.sent + roundTrip / 2)
      }
    }
  }

  // Hits are the same for every room, so they're downloaded (and cached) like a file. Starts in the lobby to be ready in time.
  const hitsNeeded = computed(() => {
    const settings = view.value?.settings
    return settings?.source === 'hits' && settings.mode === 'type' ? settings.difficulty : null
  })
  watch(hitsNeeded, async (difficulty) => {
    let stop = false
    onWatcherCleanup(() => (stop = true))
    while (difficulty && !stop) {
      try {
        const data = await $fetch<GameData>('/api/hits', { query: { difficulty } })
        if (!stop) tracks.value = data.tracks
        return
      } catch {
        await new Promise((r) => setTimeout(r, 2000))
      }
    }
  })

  function send(msg: ClientMessage) {
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg))
  }

  function ping() {
    if (ws?.readyState !== WebSocket.OPEN) return
    ws.send(ROOM_PING)
    clearTimeout(pongTimer)
    pongTimer = setTimeout(open, PING_TIMEOUT)
  }

  function leave() {
    send({ type: 'leave' })
    clearTimeout(retryTimer)
    setJoinedRoom(null)
    detach()
  }

  // Phones freeze background tabs, often leaving a dead connection behind: check as soon as we're visible again
  function onVisible() {
    if (document.visibilityState !== 'visible' || !name || ended.value) return
    if (ws?.readyState === WebSocket.OPEN) ping()
    else if (ws?.readyState !== WebSocket.CONNECTING) open()
  }

  let tick: ReturnType<typeof setInterval>
  let keepalive: ReturnType<typeof setInterval>
  onMounted(() => {
    tick = setInterval(() => (now.value = Date.now() + clockOffset), 100)
    keepalive = setInterval(ping, PING_INTERVAL)
    document.addEventListener('visibilitychange', onVisible)
  })
  onBeforeUnmount(() => {
    clearInterval(tick)
    clearInterval(keepalive)
    clearTimeout(retryTimer)
    document.removeEventListener('visibilitychange', onVisible)
    detach()
  })

  return reactive({
    code,
    view,
    tracks,
    connected,
    ended,
    error,
    now,
    connect,
    send,
    leave,
    /** Convert a server timestamp to this device's clock. */
    toLocalTime: (serverTime: number) => serverTime - clockOffset,
  })
}
