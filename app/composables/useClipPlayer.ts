let ctx: AudioContext | null = null
function audioContext(): AudioContext {
  if (!ctx) ctx = new AudioContext()
  return ctx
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
    buffer = await fetchBuffer(previewUrl)
    startOffset = findAudioStart(buffer)
    cache.delete(previewUrl) // don't hold on to old buffers
  }

  async function play(seconds: number) {
    if (!buffer) return
    const ac = audioContext()
    if (ac.state === 'suspended') await ac.resume()
    stop()

    const duration = Math.min(seconds, buffer.duration - startOffset)
    const src = ac.createBufferSource()
    src.buffer = buffer
    const gain = ac.createGain()
    src.connect(gain).connect(ac.destination)

    const t0 = ac.currentTime + 0.01
    const fade = Math.min(FADE, duration / 4)
    gain.gain.setValueAtTime(0, t0)
    gain.gain.linearRampToValueAtTime(1, t0 + fade)
    gain.gain.setValueAtTime(1, t0 + duration - fade)
    gain.gain.linearRampToValueAtTime(0, t0 + duration)

    src.start(t0, startOffset, duration)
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

  return { isPlaying, progress, elapsed, load, preload, play, stop }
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
