import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { normalizeText } from '../shared/utils/normalize.ts'
import { baseTitle } from './deezer.ts'
import { fetchChart } from './kworb.ts'

const SPANISH_SPEAKING = ['mx', 'es', 'ar', 'co', 'cl', 'pe']
/** Not the US, where plenty of Spanish songs chart that English speakers don't know. */
const ENGLISH_SPEAKING = ['gb', 'au']
/** A Spanish song that got this high in an English-speaking country is one most people there have heard. */
const CROSSOVER_PEAK = 25
/** Other Spanish hits everyone knows: from before Spotify's charts began, charted under another version, or bigger in the US. */
const CROSSOVERS = new Set(
  [
    'Gasolina',
    'Danza Kuduro',
    'Feliz Navidad',
    'Suavemente',
    'Bailando',
    'Macarena',
    'La Bamba',
    'Oye Como Va',
    'Waka Waka',
    'telepatía',
  ].map(normalizeText),
)

/** Share of an artist's or song's chart streams from Spanish-speaking countries that makes it worth looking up. */
const SUSPICIOUS = 0.35
const OBVIOUS = 0.9
/** If this many of an artist's biggest hits are all in Spanish, so are their others that only Spanish-speaking countries play. */
const SAMPLE = 3
/** LRCLIB turns requests away when they come much faster than this. */
const MS_PER_REQUEST = 450
const MAX_FAILED = 30
/** Languages already looked up, so the next update only has to check new songs. Not committed. */
const CACHE = new URL('../.data/spanish.json', import.meta.url)

export interface Song {
  artist: string
  title: string
}

const songKey = (s: Song) => `${normalizeText(s.artist)}|${normalizeText(baseTitle(s.title))}`

/**
 * The songs that are in Spanish and never caught on with English speakers. Charts tell which artists and songs to suspect,
 * then the lyrics decide, since plenty of English songs are also biggest in Latin America. Expects the biggest hits first.
 */
export async function findSpanish<T extends Song>(songs: T[]): Promise<Set<T>> {
  const charts = await loadCharts()
  const byArtist = Map.groupBy(songs, (s) => normalizeText(s.artist))
  const lookup = lyricsLookup()
  const spanish = new Set<T>()

  const checkAll = async (list: T[]) => {
    const results = await Promise.all(list.map(lookup.isSpanish))
    return list.map((song, i) => ({ song, spanish: results[i]! }))
  }
  await Promise.all(
    [...byArtist].map(async ([artist, all]) => {
      // Artists who never charted could be from anywhere
      const suspect = (charts.share(artist) ?? 1) >= SUSPICIOUS
      const first = suspect ? all.slice(0, SAMPLE) : all.filter((s) => (charts.share(songKey(s)) ?? 0) >= SUSPICIOUS)
      const sample = await checkAll(first)
      const known = sample.filter((r) => r.spanish !== null)
      const rest = all.filter((s) => !first.includes(s))
      const inSpanish = known.filter((r) => r.spanish)
      // No lyrics: go with most of the artist's other songs
      const usually = inSpanish.length > known.length / 2
      const always = inSpanish.length === known.length
      const obvious = (song: T) => always && (charts.share(songKey(song)) ?? 0) >= OBVIOUS
      const others = suspect && inSpanish.length ? await checkAll(rest.filter((s) => !obvious(s))) : []
      for (const r of [...sample, ...others]) if (r.spanish ?? (suspect && usually)) spanish.add(r.song)
      if (suspect && inSpanish.length) for (const song of rest) if (obvious(song)) spanish.add(song)
    }),
  )
  lookup.save()
  for (const song of spanish) if (charts.crossedOver(song)) spanish.delete(song)
  return spanish
}

/** Whether lyrics are mostly Spanish. A few Spanish lines in an English song don't count. */
export function isSpanishText(text: string): boolean {
  const words = normalizeText(text).split(' ')
  const share = (list: Set<string>) => words.filter((w) => list.has(w)).length / words.length
  // Spanish lyrics score 0.25 to 0.5. Portuguese, Italian and French share many of the words, so they get up to 0.2 or so,
  // and French sometimes more, but they hardly use the ones only Spanish has.
  return share(SPANISH) >= 0.24 && share(SPANISH) > share(ENGLISH) && share(ONLY_SPANISH) >= 0.02
}

// The most common words, without accents
const SPANISH = new Set(
  'que de la el en y a los las se no me lo te un una por con mi tu su es si yo ti ya pero para como mas al del'.split(' '),
)
const ONLY_SPANISH = new Set('el los las yo una pero muy'.split(' '))
const ENGLISH = new Set('the and you i my to of is it that your we be on this for with a in me'.split(' '))

async function loadCharts() {
  /** Share of each country's chart streams, by artist and by song, so that big countries don't count for more. */
  const spanish = new Map<string, number>()
  const english = new Map<string, number>()
  const peaks = new Map<string, number>()
  await Promise.all(
    [...SPANISH_SPEAKING, ...ENGLISH_SPEAKING].map(async (country) => {
      const rows = await fetchChart(country)
      if (rows.length < 1000) throw new Error(`Kworb’s chart for ${country} looks wrong. Has the page changed?`)
      const inEnglish = ENGLISH_SPEAKING.includes(country)
      const totals = inEnglish ? english : spanish
      const all = rows.reduce((sum, r) => sum + r.streams, 0) * (inEnglish ? ENGLISH_SPEAKING : SPANISH_SPEAKING).length
      for (const row of rows) {
        const song = songKey(row)
        for (const key of [normalizeText(row.artist), song]) totals.set(key, (totals.get(key) ?? 0) + row.streams / all)
        if (inEnglish) peaks.set(song, Math.min(peaks.get(song) ?? Infinity, row.peak))
      }
    }),
  )
  return {
    /** From 0 (only English-speaking countries) to 1 (only Spanish-speaking), or undefined if it never charted. */
    share(key: string): number | undefined {
      const es = spanish.get(key) ?? 0
      const en = english.get(key) ?? 0
      return es + en ? es / (es + en) : undefined
    },
    crossedOver: (song: Song) =>
      (peaks.get(songKey(song)) ?? Infinity) <= CROSSOVER_PEAK || CROSSOVERS.has(normalizeText(baseTitle(song.title))),
  }
}

function lyricsLookup() {
  let cache: Record<string, boolean | null> = {}
  try {
    cache = JSON.parse(readFileSync(CACHE, 'utf8'))
  } catch {
    // First run
  }
  const save = () => {
    mkdirSync(new URL('.', CACHE), { recursive: true })
    writeFileSync(CACHE, JSON.stringify(cache))
  }
  let done = 0
  let failed = 0
  return {
    save,
    /** Null if there are no lyrics to go by. */
    async isSpanish(song: Song): Promise<boolean | null> {
      const key = songKey(song)
      if (key in cache) return cache[key]!
      const short = baseTitle(song.title)
      let lyrics: string | null
      try {
        lyrics = await fetchLyrics(song.artist, song.title)
        if (!lyrics && short !== song.title) lyrics = await fetchLyrics(song.artist, short)
      } catch (e) {
        console.warn(`Couldn’t check the language of ${song.title}: ${(e as Error).message}`)
        if (++failed > MAX_FAILED) throw new Error('Couldn’t look up too many lyrics. Try again later.')
        return null
      }
      if (++done % 200 === 0) {
        console.log(`Checked the language of ${done} songs`)
        save()
      }
      return (cache[key] = lyrics ? isSpanishText(lyrics) : null)
    },
  }
}

let nextSlot = 0
async function fetchLyrics(artist: string, title: string): Promise<string | null> {
  for (let attempt = 1; ; attempt++) {
    const wait = nextSlot - Date.now()
    nextSlot = Math.max(nextSlot, Date.now()) + MS_PER_REQUEST
    if (wait > 0) await new Promise((r) => setTimeout(r, wait))
    try {
      const res = await fetch(`https://lrclib.net/api/get?${new URLSearchParams({ artist_name: artist, track_name: title })}`, {
        headers: { 'user-agent': 'song-language-check/1.0' },
        signal: AbortSignal.timeout(20_000),
      })
      if (res.status === 404) return null
      if (res.status === 429) nextSlot = Math.max(nextSlot, Date.now() + Number(res.headers.get('retry-after') ?? 1) * 1000)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return ((await res.json()) as { plainLyrics?: string }).plainLyrics || null
    } catch (e) {
      if (attempt === 6) throw e
      await new Promise((r) => setTimeout(r, attempt * 1000))
    }
  }
}
