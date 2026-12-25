import type { FetchError } from 'ofetch'

const API = 'https://api.spotify.com/v1'

let cachedToken: { value: string; expiresAt: number } | null = null

async function getToken(): Promise<string> {
  if (cachedToken && Date.now() < cachedToken.expiresAt - 60_000) return cachedToken.value

  const { spotifyClientId, spotifyClientSecret } = useRuntimeConfig()
  if (!spotifyClientId || !spotifyClientSecret) {
    throw createError({
      statusCode: 500,
      message:
        'Missing Spotify credentials. Copy .env.example to .env and set NUXT_SPOTIFY_CLIENT_ID / NUXT_SPOTIFY_CLIENT_SECRET.',
    })
  }

  const res = await $fetch<{ access_token: string; expires_in: number }>(
    'https://accounts.spotify.com/api/token',
    {
      method: 'POST',
      headers: {
        Authorization: 'Basic ' + btoa(`${spotifyClientId}:${spotifyClientSecret}`),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
    },
  )
  cachedToken = { value: res.access_token, expiresAt: Date.now() + res.expires_in * 1000 }
  return res.access_token
}

async function spotify<T>(pathOrUrl: string, query?: Record<string, string | number>): Promise<T> {
  const token = await getToken()
  const url = pathOrUrl.startsWith('http') ? pathOrUrl : API + pathOrUrl
  return (await $fetch<unknown, string>(url, { headers: { Authorization: `Bearer ${token}` }, query })) as T
}

function statusOf(err: unknown): number | undefined {
  return (err as FetchError)?.response?.status ?? (err as FetchError)?.statusCode
}

// ---------------------------------------------------------------------------
// URL parsing

export function parseSpotifyUrl(input: string): { type: 'playlist' | 'artist'; id: string } {
  const s = input.trim()
  const uri = s.match(/^spotify:(playlist|artist):([A-Za-z0-9]+)$/)
  if (uri) return { type: uri[1] as 'playlist' | 'artist', id: uri[2]! }

  try {
    const u = new URL(s)
    if (u.hostname.endsWith('spotify.com')) {
      const m = u.pathname.match(/\/(playlist|artist)\/([A-Za-z0-9]+)/)
      if (m) return { type: m[1] as 'playlist' | 'artist', id: m[2]! }
    }
  } catch {
    /* not a URL */
  }
  throw createError({
    statusCode: 400,
    message: 'That doesn’t look like a Spotify playlist or artist link.',
  })
}

// ---------------------------------------------------------------------------
// Response shapes (only the fields we use)

interface SpImage { url: string; width?: number }
interface SpArtist { id: string; name: string }
interface SpTrack {
  id: string | null
  name: string
  type?: string
  is_local?: boolean
  artists: SpArtist[]
  album?: { images?: SpImage[] }
  external_ids?: { isrc?: string }
}
interface Paging<T> { items: T[]; next: string | null }
interface SpPlaylistEntry { track?: SpTrack | null; item?: SpTrack | null }
interface SpAlbum { id: string; name: string; images?: SpImage[] }

function pickImage(images?: SpImage[]): string | undefined {
  if (!images?.length) return undefined
  // Prefer a medium-sized image (~300px)
  const sorted = [...images].sort((a, b) => (a.width ?? 0) - (b.width ?? 0))
  return (sorted.find((i) => (i.width ?? 0) >= 250) ?? sorted[sorted.length - 1])!.url
}

function toTrack(t: SpTrack, fallbackArt?: string): Track | null {
  if (!t || !t.id || t.is_local || (t.type && t.type !== 'track')) return null
  return {
    id: t.id,
    name: t.name,
    artists: t.artists.map((a) => a.name),
    isrc: t.external_ids?.isrc,
    albumArt: pickImage(t.album?.images) ?? fallbackArt,
  }
}

/** Like Promise.all(items.map(fn)) but only `size` requests in flight at once (kind to rate limits). */
async function mapInBatches<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = []
  for (let i = 0; i < items.length; i += size) {
    out.push(...(await Promise.all(items.slice(i, i + size).map(fn))))
  }
  return out
}

function dedupe(tracks: Track[]): Track[] {
  const seen = new Set<string>()
  return tracks.filter((t) => {
    const key = normalizeTitle(t.name) + '|' + normalizeText(t.artists[0] ?? '')
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

// ---------------------------------------------------------------------------
// Playlists

export async function getPlaylist(id: string): Promise<GameData> {
  let meta: { name: string }
  try {
    meta = await spotify<{ name: string }>(`/playlists/${id}`, { fields: 'name' })
  } catch (err) {
    if (statusOf(err) === 404) {
      throw createError({
        statusCode: 404,
        message:
          'Playlist not found. It may be private, or a Spotify-made playlist (those are blocked for new API apps).',
      })
    }
    throw err
  }

  // Spotify renamed /tracks -> /items; try the new one first.
  let entries: SpPlaylistEntry[] = []
  for (const endpoint of ['items', 'tracks']) {
    try {
      entries = []
      let next: string | null = `${API}/playlists/${id}/${endpoint}?limit=100`
      while (next) {
        const page: Paging<SpPlaylistEntry> = await spotify(next)
        entries.push(...page.items)
        next = page.next
      }
      break
    } catch (err) {
      if (endpoint === 'tracks') throw err
    }
  }

  const tracks = dedupe(
    entries.map((e) => toTrack((e.track ?? e.item) as SpTrack)).filter((t): t is Track => !!t),
  )
  return { title: meta.name, type: 'playlist', tracks }
}

// ---------------------------------------------------------------------------
// Artists

const MAX_RELEASES = 30

export async function getArtist(id: string): Promise<GameData> {
  let artist: SpArtist
  try {
    artist = await spotify<SpArtist>(`/artists/${id}`)
  } catch (err) {
    if (statusOf(err) === 404 || statusOf(err) === 400) {
      throw createError({ statusCode: 404, message: 'Artist not found.' })
    }
    throw err
  }

  const tracks: Track[] = []

  // Albums + singles. (/artists/{id}/top-tracks was removed for Development Mode apps in Feb 2026.)
  const albums: SpAlbum[] = []
  let next: string | null = `${API}/artists/${id}/albums?include_groups=album,single&limit=10`
  while (next && albums.length < MAX_RELEASES) {
    const page: Paging<SpAlbum> = await spotify(next)
    albums.push(...page.items)
    next = page.next
  }

  const albumTracks = await mapInBatches(albums.slice(0, MAX_RELEASES), 6, async (album) => {
      try {
        const page = await spotify<Paging<SpTrack>>(`/albums/${album.id}/tracks`, { limit: 50 })
        const art = pickImage(album.images)
        return page.items
          .filter((t) => t.artists.some((a) => a.id === id))
          .map((t) => toTrack(t, art))
          .filter((t): t is Track => !!t)
      } catch {
        return []
      }
  })
  tracks.push(...albumTracks.flat())

  return { title: artist.name, type: 'artist', tracks: dedupe(tracks) }
}
