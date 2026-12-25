const STORAGE_KEY = 'song-guesser:search-artists'

/** Whether the guess search also matches artist names (vs. song titles only). Remembered across visits. */
export function useSearchArtists() {
  const setting = useState<boolean>('search-artists', () => {
    if (import.meta.server) return true
    try {
      return localStorage.getItem(STORAGE_KEY) !== 'false'
    } catch {
      return true
    }
  })

  watch(setting, (v) => {
    try {
      localStorage.setItem(STORAGE_KEY, String(v))
    } catch {}
  })

  return setting
}
