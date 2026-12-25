const DEBOUNCE_MS = 250

/** Search every song on Deezer as you type. Old results stay up until the new ones arrive. */
export function useSongSearch(query: Ref<string>, options: () => { enabled: boolean; artists: boolean; versions: boolean }) {
  const found = shallowRef<{ query: string; tracks: Track[] }>({ query: '', tracks: [] })
  const error = ref<string | null>(null)
  const trimmed = computed(() => query.value.trim())
  /** The results shown are for something typed earlier. */
  const searching = computed(() => options().enabled && found.value.query !== trimmed.value && !error.value)

  watch(
    [trimmed, () => options().artists],
    ([q], _, onCleanup) => {
      if (!options().enabled) return
      error.value = null
      if (!q) {
        found.value = { query: '', tracks: [] }
        return
      }
      const request = new AbortController()
      const timer = setTimeout(async () => {
        const { artists, versions } = options()
        try {
          const tracks = await $fetch<Track[]>('/api/search', {
            query: { q, artists: Number(artists), versions: Number(versions) },
            signal: request.signal,
            retry: 1,
            retryDelay: 1000,
          })
          if (!request.signal.aborted) found.value = { query: q, tracks }
        } catch (e) {
          if (!request.signal.aborted) error.value = errorMessage(e)
        }
      }, DEBOUNCE_MS)
      onCleanup(() => {
        clearTimeout(timer)
        request.abort()
      })
    },
  )

  return { results: computed(() => found.value.tracks), searching, error }
}
