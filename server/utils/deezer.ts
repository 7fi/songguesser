const DEEZER = 'https://api.deezer.com'

interface DzTrack {
  id: number
  title: string
  isrc?: string
  preview?: string
  artist?: { id: number; name: string }
  album?: { cover_medium?: string }
}
interface DzError {
  error?: { code: number; message: string }
}

/** Deezer reports errors, including hitting its rate limit, with a normal 200 response. */
async function deezer<T extends object>(path: string, query?: Record<string, string | number>): Promise<T> {
  const res = (await $fetch<DzError>(DEEZER + path, { query })) as T & DzError
  if (res.error) throw new Error(`Deezer: ${res.error.message}`)
  return res
}

function toSong(t: DzTrack): Track {
  const id = `dz${t.id}`
  return {
    id,
    name: t.title,
    // Lists of songs only come with the main artist, but for hits we know the rest
    artists: hits.get(id)?.artists ?? [t.artist?.name ?? 'Unknown artist'],
    isrc: t.isrc || undefined,
    albumArt: t.album?.cover_medium || undefined,
  }
}

/**
 * Search every song that has a preview.
 * `artists`: also match artist names, not just titles. `versions`: list remixes, live takes etc. separately.
 */
export async function searchSongs(q: string, opts: { artists: boolean; versions: boolean }): Promise<Track[]> {
  const { data = [] } = await deezer<{ data?: DzTrack[] }>('/search', { q, limit: opts.artists ? 50 : 100 }) // artist matches get dropped below
  const words = normalizeText(q).split(' ')

  // The same song is often listed many times. Group them at their best-ranked spot, plainest title first.
  const groups = new Map<string, Track[]>()
  for (const t of data) {
    if (!t.preview) continue
    const song = toSong(t)
    const title = normalizeText(song.name)
    if (!opts.artists && !words.every((w) => title.includes(w))) continue
    const key = `${normalizeTitle(song.name)}|${normalizeText(song.artists[0]!)}`
    const group = groups.get(key) ?? []
    groups.set(key, group)
    if (!group.some((s) => normalizeText(s.name) === title)) group.push(song)
  }
  return [...groups.values()]
    .map((group) => group.sort((a, b) => a.name.length - b.name.length))
    .flatMap((group) => (opts.versions ? group : group.slice(0, 1)))
    .slice(0, 20)
}

/** Believable wrong answers for multiple choice: songs by the same and similar artists, or else current hits. */
export async function findDecoys(track: Track): Promise<Track[]> {
  try {
    const { artist } = await deezer<DzTrack>(`/track/${track.id.slice(2)}`)
    const { data = [] } = await deezer<{ data?: DzTrack[] }>(`/artist/${artist!.id}/radio`, { limit: 25 })
    if (data.length >= 10) return data.map(toSong)
  } catch {
    /* fall through */
  }
  const { data = [] } = await deezer<{ data?: DzTrack[] }>('/chart/0/tracks', { limit: 50 })
  return data.map(toSong)
}

/** Find a 30s preview mp3 on Deezer for a song from Spotify or from `searchSongs`. Returns null if nothing usable. */
export async function findPreview(q: { id?: string; isrc?: string; name: string; artist: string }): Promise<string | null> {
  // Songs from Deezer itself. Preview links expire, so get a fresh one.
  if (q.id && isDeezerId(q.id)) {
    try {
      const t = await deezer<DzTrack>(`/track/${q.id.slice(2)}`)
      if (t.preview) return t.preview
    } catch {
      /* fall through */
    }
  }

  // 1) Exact match by ISRC
  if (q.isrc) {
    try {
      const t = await $fetch<DzTrack & { error?: unknown }>(`${DEEZER}/track/isrc:${encodeURIComponent(q.isrc)}`)
      if (!t.error && t.preview) return t.preview
    } catch {
      /* fall through */
    }
  }

  // 2) Search, strict then loose
  const title = stripForSearch(q.name)
  const queries = [`artist:"${q.artist}" track:"${title}"`, `${q.artist} ${title}`]
  for (const query of queries) {
    try {
      const res = await $fetch<{ data?: DzTrack[] }>(`${DEEZER}/search`, { query: { q: query, limit: 10 } })
      const hit = bestMatch(res.data ?? [], q.name, q.artist)
      if (hit?.preview) return hit.preview
    } catch {
      /* try next */
    }
  }
  return null
}

function stripForSearch(name: string): string {
  // Remove "(feat. X)", "- Remastered 2011" etc. which confuse search
  return name.replace(/\s*[([].*?[)\]]/g, '').replace(/\s+-\s+.*$/, '').trim() || name
}

function bestMatch(results: DzTrack[], name: string, artist: string): DzTrack | undefined {
  const wantTitle = normalizeTitle(name)
  const wantArtist = normalizeText(artist)
  const withPreview = results.filter((r) => r.preview)
  const artistOk = (r: DzTrack) => {
    const a = normalizeText(r.artist?.name ?? '')
    return a.includes(wantArtist) || wantArtist.includes(a)
  }
  return (
    withPreview.find((r) => normalizeTitle(r.title) === wantTitle && artistOk(r)) ??
    withPreview.find((r) => artistOk(r) && normalizeTitle(r.title).includes(wantTitle)) ??
    withPreview.find((r) => normalizeTitle(r.title) === wantTitle)
  )
}
