export type RoundStatus = 'loading' | 'guessing' | 'won' | 'lost' | 'done'

/** The loaded hits, playlist or artist, shared between the index and play pages. */
export const useGameData = () => useState<GameData | null>('game-data', () => null)

export function useGame(data: GameData) {
  const player = useClipPlayer()

  const isHits = data.type === 'hits'
  const newQueue = () => (isHits ? limitPerArtist(shuffle(data.tracks)) : shuffle(data.tracks))

  // For hits this is far more than one game needs, so songs without audio can be replaced
  const queue = ref<Track[]>(newQueue())
  const current = ref<Track | null>(null)
  const stageIndex = ref(0)
  const status = ref<RoundStatus>('loading')
  const guesses = ref<GuessResult[]>([])
  const score = ref(0)
  const roundsPlayed = ref(0)
  const roundsWon = ref(0)
  const results = ref<SongResult[]>([])
  const skippedNoPreview = ref(0)
  const error = ref<string | null>(null)

  const stageSeconds = computed(() => STAGES[stageIndex.value]!)
  const isOver = computed(() => status.value === 'won' || status.value === 'lost')
  /** Songs left after this one. */
  const remaining = computed(() =>
    isHits ? Math.max(0, HITS_SONGS - roundsPlayed.value - (isOver.value ? 0 : 1)) : queue.value.length,
  )
  const highScore = ref(data.difficulty ? readHighScore(data.difficulty) : 0)
  /** Whether this game beat your high score. Only known once it's finished. */
  const newHighScore = ref(false)

  // Preview URL lookups, cached so prefetching isn't wasted
  const previewCache = new Map<string, Promise<string | null>>()
  function resolvePreview(t: Track): Promise<string | null> {
    let p = previewCache.get(t.id)
    if (!p) {
      p = $fetch<{ previewUrl: string | null }>('/api/preview', {
        query: { id: t.id, isrc: t.isrc, name: t.name, artist: t.artists[0] ?? '' },
      })
        .then((r) => r.previewUrl)
        .catch(() => null)
      previewCache.set(t.id, p)
    }
    return p
  }

  function prefetchNext() {
    const next = queue.value[0]
    if (!next || !remaining.value) return
    resolvePreview(next).then((url) => url && player.preload(url))
  }

  async function startRound() {
    player.stop()
    status.value = 'loading'
    error.value = null
    guesses.value = []
    stageIndex.value = 0
    current.value = null

    while (queue.value.length && !(isHits && roundsPlayed.value >= HITS_SONGS)) {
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

  /** Start over with a fresh pick of songs. */
  async function playAgain() {
    queue.value = newQueue()
    score.value = 0
    roundsPlayed.value = 0
    roundsWon.value = 0
    results.value = []
    skippedNoPreview.value = 0
    newHighScore.value = false
    await startRound()
  }

  function endRound(won: boolean) {
    status.value = won ? 'won' : 'lost'
    roundsPlayed.value++
    const points = won ? POINTS[stageIndex.value]! : 0
    if (won) roundsWon.value++
    score.value += points
    results.value.push({ track: current.value!, won, points, seconds: stageSeconds.value })
    // Saved as soon as the last song is over, in case the player leaves without opening the final score
    if (data.difficulty && roundsPlayed.value === HITS_SONGS && score.value > highScore.value) {
      highScore.value = score.value
      newHighScore.value = true
      saveHighScore(data.difficulty, score.value)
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
    results,
    skippedNoPreview,
    remaining,
    highScore,
    newHighScore,
    error,
    startRound,
    playAgain,
    submitGuess,
    skip,
    jumpToStage,
    giveUp,
    playCurrent,
  }
}
