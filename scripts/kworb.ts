const KWORB = 'https://kworb.net/spotify'
/** Kworb is a small site: few requests at a time, and only as much of each page as we need. */
const PARALLEL = 6

export interface Hit {
  /** The main artist first, as far as Kworb knows. */
  artists: string[]
  title: string
  streams: number
}

/** Every song with at least `min` Spotify streams, most streamed first. Versions of a song are listed separately. */
export async function fetchHits(min: number): Promise<Hit[]> {
  const hits = new Map<string, Hit>()
  const keyOf = (hit: Hit) => `${hit.streams}|${hit.title.slice(0, 3).toLowerCase()}`
  const add = (hit: Hit) => {
    // A song several artists share is on all their pages, with the same count. Whoever comes first is the main artist (they are
    // in the overall list), but keep the fullest title, since the overall list leaves out things like "- Remix".
    const key = keyOf(hit)
    const known = hits.get(key)
    if (!known) return void hits.set(key, hit)
    if (hit.title.length > known.title.length) known.title = hit.title
    if (!known.artists.includes(hit.artists[0]!)) known.artists.push(hit.artists[0]!)
  }

  // The overall list has every artist, but stops at 2500 songs
  for (const row of rows(await (await get('/songs.html')).text())) {
    const split = row.name.indexOf(' - ')
    if (split > 0 && row.streams >= min) add({ artists: [row.name.slice(0, split)], title: row.name.slice(split + 3), streams: row.streams })
  }

  // The rest comes from the pages of the biggest artists
  const artists = new Map<string, string>()
  for (const page of ['/artists.html', '/listeners.html']) {
    const html = await (await get(page)).text()
    for (const [, id, name] of html.matchAll(/artist\/(\w+)_songs\.html">([^<]+)</g)) artists.set(id!, decode(name!))
  }
  /** Songs under the name of someone who isn't the main artist on Spotify, but may be on Deezer. */
  const guests: Hit[] = []
  const queue = [...artists]
  let failed = 0
  await Promise.all(
    Array.from({ length: PARALLEL }, async () => {
      for (let next = queue.pop(); next; next = queue.pop()) {
        const [id, artist] = next
        if (queue.length % 500 === 0) console.log(`${queue.length} artists to go, ${hits.size} songs`)
        try {
          for (const row of await topRows(`/artist/${id}_songs.html`, min)) {
            const hit = { artists: [artist], title: row.name, streams: row.streams }
            if (row.feature) guests.push(hit)
            else add(hit)
          }
        } catch (e) {
          failed++
          console.warn(`Skipped ${artist}: ${(e as Error).message}`)
        }
      }
    }),
  )
  if (failed > artists.size / 50) throw new Error(`Couldn’t load ${failed} of ${artists.size} artists. Try again later.`)
  for (const hit of guests) if (hits.has(keyOf(hit))) add(hit) // only adds their name
  return [...hits.values()].sort((a, b) => b.streams - a.streams)
}

export interface ChartRow {
  artist: string
  title: string
  /** Best position on the country's weekly top 200. */
  peak: number
  streams: number
}

/** Every song that has been on a country's weekly Spotify chart, since 2013. */
export async function fetchChart(country: string): Promise<ChartRow[]> {
  const html = await (await get(`/country/${country}_weekly_totals.html`)).text()
  const row = /<div><a [^>]*>(.*?)<\/a> - <a [^>]*>(.*?)<\/a>.*?<\/div><\/td>\s*<td>[\d,]+<\/td>\s*<td>[\d,]*<\/td>\s*<td>(\d+)<\/td>[\s\S]*?<td>([\d,]+)<\/td><\/tr>/g
  return [...html.matchAll(row)].map(([, artist, title, peak, streams]) => ({
    artist: decode(artist!),
    title: decode(title!),
    peak: Number(peak),
    streams: Number(streams!.replaceAll(',', '')),
  }))
}

async function get(path: string): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(KWORB + path, { signal: AbortSignal.timeout(30_000) })
      if (res.ok) return res
      throw new Error(`HTTP ${res.status}`)
    } catch (e) {
      if (attempt === 3) throw e
      await new Promise((r) => setTimeout(r, attempt * 2000))
    }
  }
}

/** Artist pages are sorted by streams, so stop downloading at the first song below `min`. */
async function topRows(path: string, min: number) {
  const res = await get(path)
  const decoder = new TextDecoder()
  let html = ''
  for await (const chunk of res.body!) {
    html += decoder.decode(chunk, { stream: true })
    if (rows(html).some((r) => r.streams < min)) break // also cancels the download
  }
  return rows(html).filter((r) => r.streams >= min)
}

function rows(html: string) {
  return [...html.matchAll(/<tr><td class="text"><div>(\* )?(.*?)<\/div><\/td><td>([\d,]+)<\/td>/g)].map(([, star, name, streams]) => ({
    feature: !!star,
    name: decode(name!.replace(/<[^>]+>/g, '')).trim(),
    streams: Number(streams!.replaceAll(',', '')),
  }))
}

function decode(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}
