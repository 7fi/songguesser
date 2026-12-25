import type { H3Event } from 'h3'

/** Song search for shared playlists. Cached, since a whole room tends to search for the same song at once. */
export default defineCachedEventHandler(
  async (event): Promise<Track[]> => {
    const { q, artists, versions } = searchQuery(event)
    if (!q) return []
    try {
      return await searchSongs(q, { artists, versions })
    } catch {
      throw createError({ statusCode: 503, message: 'Song search is busy. Try again in a few seconds.' })
    }
  },
  {
    maxAge: 60 * 60,
    swr: false,
    getKey: (event) => {
      const { q, artists, versions } = searchQuery(event)
      return `${Number(artists)}${Number(versions)}${encodeURIComponent(q.toLowerCase())}`
    },
  },
)

function searchQuery(event: H3Event) {
  const query = getQuery(event)
  return {
    q: String(query.q ?? '').replace(/["\s]+/g, ' ').trim().slice(0, 100),
    artists: query.artists === '1',
    versions: query.versions === '1',
  }
}
