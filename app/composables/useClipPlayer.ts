let ctx: AudioContext | null = null
/** True while the browser is blocking sound until the user taps something. */
const audioLocked = ref(false)

function audioContext(): AudioContext {
  if (!ctx) {
    const ac = (ctx = new AudioContext())
    // Let iPhones play sound even with the ring switch on silent (Safari 16.4+)
    const session = (navigator as { audioSession?: { type: string } }).audioSession
    if (session) session.type = 'playback'
    const update = () => (audioLocked.value = ac.state !== 'running')
    ac.addEventListener('statechange', update)
    update()
    // Safari pauses audio when you switch apps or tabs and doesn't always bring it back, so nudge it on return.
    // If it insists on a tap, any tap will do.
    const wake = () => {
      if (ac.state !== 'running' && document.visibilityState === 'visible') ac.resume().catch(() => {})
    }
    document.addEventListener('visibilitychange', wake)
    // Not touchend: hiding the "turn on sound" button before the click lands would shift the answers under the finger
    for (const type of ['click', 'keydown']) document.addEventListener(type, wake, true)
  }
  return ctx
}

/** Wait until sound is allowed. Safari's resume() can reject or never settle, so go by the actual state. */
function whenRunning(ac: AudioContext): Promise<void> {
  if (ac.state === 'running') return Promise.resolve()
  return new Promise((resolve) => {
    const check = () => {
      if (ac.state !== 'running') return
      ac.removeEventListener('statechange', check)
      resolve()
    }
    ac.addEventListener('statechange', check)
    ac.resume().then(check, () => {})
  })
}

/** Call from a click/tap handler so sound can start later without one (e.g. when a multiplayer round begins). */
export function unlockAudio() {
  audioContext().resume().catch(() => {})
}

const FADE = 0.005 // 5ms fades avoid clicks on very short clips

/**
 * Loads a preview into an AudioBuffer and plays sample-accurate clips from its start.
 */
export function useClipPlayer() {
  const isPlaying = ref(false)
  const progress = ref(0) // 0..1 within the current clip
  const elapsed = ref(0) // seconds into the current clip

  let buffer: AudioBuffer | null = null
  let startOffset = 0
  let source: AudioBufferSourceNode | null = null
  let raf = 0
  let loadId = 0
  let playId = 0
  const cache = new Map<string, Promise<AudioBuffer>>()

  function fetchBuffer(previewUrl: string): Promise<AudioBuffer> {
    let p = cache.get(previewUrl)
    if (!p) {
      p = (async () => {
        const res = await fetch(`/api/audio?url=${encodeURIComponent(previewUrl)}`)
        if (!res.ok) throw new Error(`Audio fetch failed (${res.status})`)
        return audioContext().decodeAudioData(await res.arrayBuffer())
      })()
      p.catch(() => cache.delete(previewUrl))
      cache.set(previewUrl, p)
    }
    return p
  }

  /** Decode in the background so the next round starts instantly. */
  function preload(previewUrl: string) {
    fetchBuffer(previewUrl).catch(() => {})
  }

  async function load(previewUrl: string) {
    stop()
    buffer = null
    const id = ++loadId
    const loaded = await fetchBuffer(previewUrl)
    cache.delete(previewUrl) // don't hold on to old buffers
    if (id !== loadId) return // a newer load took over
    buffer = loaded
    startOffset = findAudioStart(buffer)
  }

  /**
   * Play the first `seconds` of the song. With `at` (a Date.now() timestamp) playback is lined up with that moment:
   * it waits if it's in the future, or joins partway through if it has already passed.
   */
  async function play(seconds: number, at?: number) {
    if (!buffer) return
    const ac = audioContext()
    stop()
    const id = playId
    await whenRunning(ac)
    if (id !== playId || !buffer) return // stopped or replaced while waiting for permission

    const lead = at === undefined ? 0 : (at - Date.now()) / 1000
    const skipped = Math.max(0, -lead)
    const duration = Math.min(seconds, buffer.duration - startOffset) - skipped
    if (duration <= 0) return
    const src = ac.createBufferSource()
    src.buffer = buffer
    const gain = ac.createGain()
    src.connect(gain).connect(ac.destination)

    const t0 = ac.currentTime + Math.max(0.01, lead)
    const fade = Math.min(FADE, duration / 4)
    gain.gain.setValueAtTime(0, t0)
    gain.gain.linearRampToValueAtTime(1, t0 + fade)
    gain.gain.setValueAtTime(1, t0 + duration - fade)
    gain.gain.linearRampToValueAtTime(0, t0 + duration)

    src.start(t0, startOffset + skipped, duration)
    src.onended = () => {
      if (source === src) {
        source = null
        isPlaying.value = false
        progress.value = 1
        elapsed.value = duration
        cancelAnimationFrame(raf)
      }
    }
    source = src
    isPlaying.value = true

    const tick = () => {
      const e = Math.max(0, Math.min(duration, ac.currentTime - t0))
      elapsed.value = e
      progress.value = duration ? e / duration : 1
      if (source === src) raf = requestAnimationFrame(tick)
    }
    tick()
  }

  function stop() {
    playId++
    cancelAnimationFrame(raf)
    if (source) {
      const s = source
      source = null
      try {
        s.stop()
      } catch {
        /* already stopped */
      }
    }
    isPlaying.value = false
    progress.value = 0
    elapsed.value = 0
  }

  onBeforeUnmount(stop)

  return { isPlaying, progress, elapsed, audioLocked, load, preload, play, stop }
}

/** Skip leading silence so a 0.1s clip actually contains music. */
function findAudioStart(buf: AudioBuffer, threshold = 0.02): number {
  const data = buf.getChannelData(0)
  const limit = Math.min(data.length, buf.sampleRate * 3) // look at most 3s in
  for (let i = 0; i < limit; i++) {
    if (Math.abs(data[i]!) > threshold) return Math.max(0, i / buf.sampleRate - 0.01)
  }
  return 0
}
