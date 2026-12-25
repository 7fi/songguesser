const STORAGE_KEY = 'song-guesser:daily'
const STREAK_KEY = 'song-guesser:daily-streak'

interface Saved {
  challenge: DailyChallenge
  guesses: GuessResult[][]
}

/** Today's challenge. Every guess is saved, so reloading the page picks up where you left off instead of starting over. */
export function useDaily() {
  const player = useClipPlayer()

  const challenge = shallowRef<DailyChallenge | null>(null)
  /** Every hit, to search when guessing. */
  const hits = shallowRef<Track[]>([])
  /** Guesses for each song. */
  const allGuesses = ref<GuessResult[][]>([])
  /** Which song is on screen. Past the last one once the challenge is finished. */
  const index = ref(0)
  const status = ref<'loading' | 'ready' | 'error'>('loading')
  const error = ref<string | null>(null)

  const current = computed(() => challenge.value?.tracks[index.value] ?? null)
  const finished = computed(() => !!challenge.value && !current.value)
  const guesses = computed(() => allGuesses.value[index.value] ?? [])
  const result = computed(() => songResult(guesses.value))
  const guessing = computed(() => status.value === 'ready' && !!current.value && !result.value.over)
  const stageIndex = computed(() => guesses.value.length - (result.value.over ? 1 : 0))
  const stageSeconds = computed(() => STAGES[stageIndex.value]!)
  const streak = shallowRef(readStreak())
  const score = computed(() => allGuesses.value.reduce((sum, g) => sum + songResult(g).points, 0))

  let loadId = 0
  let prefetched: { id: string; url: Promise<string> } | null = null

  function prefetchNext() {
    const upcoming = challenge.value?.tracks[index.value + 1]
    if (!upcoming) return
    prefetched = { id: upcoming.id, url: findPreviewUrl(upcoming) }
    prefetched.url.then(player.preload, () => {})
  }

  /** Load today's challenge, or whatever part of it failed to load last time. */
  async function load() {
    const id = ++loadId
    player.stop()
    status.value = 'loading'
    error.value = null
    try {
      if (!challenge.value) {
        const date = localDate()
        const saved = read<Saved>(STORAGE_KEY)
        const today = saved?.challenge.date === date ? saved : null
        const loaded = today?.challenge ?? (await $fetch<DailyChallenge>('/api/daily', { query: { date } }))
        if (id !== loadId) return
        challenge.value = loaded
        allGuesses.value = today?.guesses ?? loaded.tracks.map(() => [])
        index.value = allGuesses.value.filter((g) => songResult(g).over).length
        updateStreak()
      }
      if (current.value) {
        const [list] = await Promise.all([
          hits.value.length ? hits.value : $fetch<GameData>('/api/hits', { query: { difficulty: 'impossible' } }).then((d) => d.tracks),
          (prefetched?.id === current.value.id ? prefetched.url : findPreviewUrl(current.value)).then(player.load),
        ])
        if (id !== loadId) return
        hits.value = list
      }
      status.value = 'ready'
      prefetchNext()
    } catch (e) {
      if (id !== loadId) return
      prefetched = null // its link may have expired, so get a new one next time
      error.value = errorMessage(e)
      status.value = 'error'
    }
  }

  async function findPreviewUrl(t: Track): Promise<string> {
    const { previewUrl } = await $fetch<{ previewUrl: string | null }>('/api/preview', {
      query: { id: t.id, name: t.name, artist: t.artists[0] ?? '' },
    }).catch(() => ({ previewUrl: null })) // the original error includes the song's name
    if (!previewUrl) throw new Error('Couldn’t load this song.')
    return previewUrl
  }

  function add(...results: GuessResult[]) {
    allGuesses.value[index.value]!.push(...results)
    store(STORAGE_KEY, { challenge: challenge.value!, guesses: allGuesses.value } satisfies Saved)
    updateStreak()
    playCurrent()
  }

  function updateStreak() {
    if (!allGuesses.value.every((g) => songResult(g).over)) return
    streak.value = extendStreak(readStreak(), challenge.value!.date)
    store(STREAK_KEY, streak.value)
  }

  const skips = (count: number) => Array.from({ length: count }, (): GuessResult => ({ kind: 'skip' }))

  function submitGuess(track: Track) {
    if (guessing.value) add({ kind: sameSong(track, current.value!) ? 'correct' : 'wrong', track })
  }

  function skip() {
    if (guessing.value) add(...skips(1))
  }

  /** Jump ahead to a later stage (marking the ones in between as skipped), or replay the current one. */
  function jumpToStage(target: number) {
    if (guessing.value && target >= stageIndex.value) add(...skips(target - stageIndex.value))
  }

  /** Also gets you past a song that won't load. */
  function giveUp() {
    if (current.value && !result.value.over) add(...skips(STAGES.length - guesses.value.length))
  }

  async function next() {
    if (!result.value.over) return
    index.value++
    await load()
  }

  function playCurrent() {
    if (status.value === 'ready') player.play(result.value.over ? 30 : stageSeconds.value)
  }

  /** Phones keep tabs around for days, so check for a new challenge when coming back. Never interrupts one that's underway. */
  function onVisible() {
    if (document.visibilityState !== 'visible' || !challenge.value || challenge.value.date === localDate()) return
    const underway = !finished.value && allGuesses.value.some((g) => g.length)
    if (underway) return
    challenge.value = null
    load()
  }
  onMounted(() => {
    document.addEventListener('visibilitychange', onVisible)
    load()
  })
  onBeforeUnmount(() => {
    loadId++
    document.removeEventListener('visibilitychange', onVisible)
  })

  return {
    player,
    challenge,
    hits,
    allGuesses,
    index,
    status,
    error,
    current,
    finished,
    guesses,
    result,
    guessing,
    stageIndex,
    stageSeconds,
    score,
    streak,
    load,
    submitGuess,
    skip,
    jumpToStage,
    giveUp,
    next,
    playCurrent,
  }
}

export function readStreak(): DailyStreak | null {
  return read(STREAK_KEY)
}

function read<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null')
  } catch {
    return null
  }
}

function store(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {}
}
