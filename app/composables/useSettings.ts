const STORAGE_KEY = 'song-guesser:search-artists'
const NAME_KEY = 'song-guesser:name'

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

/** Your display name in multiplayer rooms. Remembered across visits. */
export function usePlayerName() {
  const name = useState<string>('player-name', () => '')
  onMounted(() => {
    try {
      name.value ||= localStorage.getItem(NAME_KEY) ?? ''
    } catch {}
  })
  return name
}

export function savePlayerName(name: string) {
  try {
    localStorage.setItem(NAME_KEY, name)
  } catch {}
}
