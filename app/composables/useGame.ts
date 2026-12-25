export const STAGES = [0.1, 0.5, 1, 3, 10, 30] as const
export const POINTS = [6, 5, 4, 3, 2, 1]

export type GuessResult =
  | { kind: 'skip' }
  | { kind: 'wrong'; track: Track }
  | { kind: 'correct'; track: Track }

export type RoundStatus = 'loading' | 'guessing' | 'won' | 'lost' | 'done'

/** The loaded playlist/artist, shared between the index and play pages. */
export const useGameData = () => useState<GameData | null>('game-data', () => null)

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j]!, a[i]!]
  }
  return a
}

export function useGame(data: GameData) {
  const player = useClipPlayer()

  const queue = ref<Track[]>(shuffle(data.tracks))
  const current = ref<Track | null>(null)
  const stageIndex = ref(0)
  const status = ref<RoundStatus>('loading')
  const guesses = ref<GuessResult[]>([])
  const score = ref(0)
  const roundsPlayed = ref(0)
  const roundsWon = ref(0)
  const skippedNoPreview = ref(0)
  const error = ref<string | null>(null)

  const stageSeconds = computed(() => STAGES[stageIndex.value]!)
  const isOver = computed(() => status.value === 'won' || status.value === 'lost')

  // Preview URL lookups, cached so prefetching isn't wasted
  const previewCache = new Map<string, Promise<string | null>>()
  function resolvePreview(t: Track): Promise<string | null> {
    let p = previewCache.get(t.id)
    if (!p) {
      p = $fetch<{ previewUrl: string | null }>('/api/preview', {
        query: { isrc: t.isrc, name: t.name, artist: t.artists[0] ?? '' },
      })
        .then((r) => r.previewUrl)
        .catch(() => null)
      previewCache.set(t.id, p)
    }
    return p
  }

  function prefetchNext() {
    const next = queue.value[0]
    if (!next) return
    resolvePreview(next).then((url) => url && player.preload(url))
  }

  async function startRound() {
    player.stop()
    status.value = 'loading'
    error.value = null
    guesses.value = []
    stageIndex.value = 0
    current.value = null

    while (queue.value.length) {
      const track = queue.value.shift()!
      const url = await resolvePreview(track)
      previewCache.delete(track.id)
      if (!url) {
        skippedNoPreview.value++
        continue
      }
      try {
        await player.load(url)
      } catch {
        skippedNoPreview.value++
        continue
      }
      current.value = track
      status.value = 'guessing'
      prefetchNext()
      return
    }
    status.value = 'done'
  }

  function endRound(won: boolean) {
    status.value = won ? 'won' : 'lost'
    roundsPlayed.value++
    if (won) {
      roundsWon.value++
      score.value += POINTS[stageIndex.value]!
    }
    // Reveal: play the full 30s preview
    player.play(30)
  }

  function advanceStage() {
    if (stageIndex.value >= STAGES.length - 1) {
      endRound(false)
    } else {
      stageIndex.value++
      player.play(stageSeconds.value)
    }
  }

  function submitGuess(track: Track) {
    if (status.value !== 'guessing' || !current.value) return
    if (sameSong(track, current.value)) {
      guesses.value.push({ kind: 'correct', track })
      endRound(true)
    } else {
      guesses.value.push({ kind: 'wrong', track })
      advanceStage()
    }
  }

  function skip() {
    if (status.value !== 'guessing') return
    guesses.value.push({ kind: 'skip' })
    advanceStage()
  }

  /** Jump ahead to a later stage (marking the ones in between as skipped), or replay the current one. */
  function jumpToStage(target: number) {
    if (status.value !== 'guessing' || target < stageIndex.value || target >= STAGES.length) return
    while (stageIndex.value < target) {
      guesses.value.push({ kind: 'skip' })
      stageIndex.value++
    }
    player.play(stageSeconds.value)
  }

  function giveUp() {
    if (status.value !== 'guessing') return
    endRound(false)
  }

  function playCurrent() {
    if (status.value === 'guessing') player.play(stageSeconds.value)
    else if (isOver.value) player.play(30)
  }

  return {
    player,
    current,
    stageIndex,
    stageSeconds,
    status,
    isOver,
    guesses,
    score,
    roundsPlayed,
    roundsWon,
    skippedNoPreview,
    remaining: computed(() => queue.value.length),
    error,
    startRound,
    submitGuess,
    skip,
    jumpToStage,
    giveUp,
    playCurrent,
  }
}
