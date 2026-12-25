const DEEZER = 'https://api.deezer.com'

interface DzTrack {
  id: number
  title: string
  preview?: string
  artist?: { name: string }
}

/** Find a 30s preview mp3 on Deezer for a Spotify track. Returns null if nothing usable. */
export async function findPreview(q: { isrc?: string; name: string; artist: string }): Promise<string | null> {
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
