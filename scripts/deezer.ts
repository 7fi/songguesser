import { normalizeText, normalizeTitle } from '../shared/utils/normalize.ts'
import type { Hit } from './kworb.ts'

/** Deezer allows 50 requests per 5 seconds. */
const MS_PER_REQUEST = 110

export interface DeezerTrack {
  id: number
  title: string
  rank: number
  preview?: string
  artist: { name: string }
  album?: { md5_image?: string }
}

/** Recordings that sound different from the hit itself. */
const ALTERED =
  /\b(live|remix|mix|rework|bootleg|mashup|acoustic|unplugged|instrumental|karaoke|sped|speed|slowed|reverb|nightcore|demo|stripped|cover|tribute|orchestral|orchestra|piano|a ?cappella|commentary|interlude|medley|8d|edit|session|sessions|originally|style of|version)\b/g
/** Not altered after all. */
const SAME_RECORDING = /\b(radio edit|single edit|album version|single version|mono version|stereo version|original mix|(original )?7 mix|original version|explicit version|clean version|taylor ?s version|[0-9]{4} (re)?mix)\b/g

/** Artists Deezer knows by another name. */
const ALIASES: Record<string, string> = { Kesha: 'Ke$ha', mgk: 'Machine Gun Kelly' }

/** Soundalikes credited in the artist name. */
const COVER_ACT = /\b(cover|made famous|originally|karaoke|tribute|style of)\b/

/** The same recording on Deezer, or null if there's no match we can be sure of. */
export async function findOnDeezer(hit: Hit): Promise<DeezerTrack | null> {
  const title = baseTitle(hit.title)
  for (const artist of hit.artists.flatMap((a) => (ALIASES[a] ? [a, ALIASES[a]] : a))) {
    for (const q of [`artist:"${artist}" track:"${title}"`, `${artist} ${title}`]) {
      const matches = (await search(q))
        .map((track) => ({ track, score: score(track, hit.title, artist) }))
        .filter((m) => m.score > 0)
        .sort((a, b) => b.score - a.score || b.track.rank - a.track.rank)
      if (matches[0]) return matches[0].track
    }
  }
  return null
}

/** Everyone credited on a song, main artist first. Search results only have the main artist. */
export async function fetchArtists(track: Pick<DeezerTrack, 'id' | 'artist'>): Promise<string[]> {
  const { contributors = [] } = await request<{ contributors?: { name: string }[] }>(`/track/${track.id}`)
  const artists = new Map<string, string>()
  for (const { name } of [track.artist, ...contributors]) {
    const key = normalizeText(name)
    if (!artists.has(key)) artists.set(key, name.trim())
  }
  return withoutRepeats([...artists.values()])
}

/** Deezer often credits a duo as well as its members. Keep whichever the main artist is, or else the members. */
export function withoutRepeats(artists: string[]): string[] {
  const pad = (name: string) => ` ${normalizeText(name)} `
  const main = pad(artists[0]!)
  return artists.filter((name, i) => {
    if (i === 0) return true
    if (normalizeText(name) && main.includes(pad(name))) return false
    const members = artists.filter((a) => a !== name && normalizeText(a) && pad(name).includes(pad(a)))
    const left = members.reduce((rest, a) => rest.replace(pad(a), ' '), pad(name))
    return members.length < 2 || !/^( |and|feat|featuring|with|x)*$/.test(left)
  })
}

/** 0 if it's a different song or recording, otherwise higher is closer. */
function score(track: DeezerTrack, wantTitle: string, wantedBy: string): number {
  if (!track.preview) return 0
  const artist = normalizeText(track.artist.name)
  const wantArtist = normalizeText(wantedBy)
  if (!` ${artist} `.includes(` ${wantArtist} `) && !` ${wantArtist} `.includes(` ${artist} `)) return 0
  if (COVER_ACT.test(artist) && !COVER_ACT.test(wantArtist)) return 0
  if (remixer(track.title) !== remixer(wantTitle)) return 0
  const altered = alterations(track.title)
  const wanted = alterations(wantTitle)
  if (altered.some((w) => !wanted.includes(w)) || wanted.some((w) => !altered.includes(w))) return 0

  const sameArtist = artist === wantArtist ? 1 : 0
  if (normalizeText(track.title) === normalizeText(wantTitle)) return 6 + sameArtist
  if (normalizeTitle(track.title) === normalizeTitle(wantTitle)) return 4 + sameArtist
  if (normalizeText(baseTitle(track.title)) === normalizeText(baseTitle(wantTitle))) return 2 + sameArtist
  return 0
}

/** Words like "live" or "remix" in the part of the title after the name itself. */
function alterations(title: string): string[] {
  const extra = normalizeText(title.slice(baseTitle(title).length)).replace(SAME_RECORDING, ' ')
  return extra.match(ALTERED) ?? []
}

/** First word of whoever a remix is by, or an empty string. "- Remix" on its own usually means extra guests, not a remixer. */
function remixer(title: string): string {
  const name = title.match(/[-([]\s*([^-()[\]]+?)\s+(?:re)?mix\b/i)?.[1]
  const first = normalizeText(name ?? '').split(' ')[0]!
  return /^(original|\d+)$/.test(first) ? '' : first
}

/** Without "(feat. X)", "- Remastered 2011" etc. */
export function baseTitle(title: string): string {
  return title.replace(/(?<=\S)\s*(?:[([]|\s-\s|\sfeat\.?\s).*$/i, '').trim()
}

async function search(q: string): Promise<DeezerTrack[]> {
  return (await request<{ data?: DeezerTrack[] }>(`/search?limit=25&q=${encodeURIComponent(q)}`)).data ?? []
}

let nextSlot = 0
async function request<T extends object>(path: string): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const wait = nextSlot - Date.now()
    nextSlot = Math.max(nextSlot, Date.now()) + MS_PER_REQUEST
    if (wait > 0) await new Promise((r) => setTimeout(r, wait))
    try {
      const res = await fetch(`https://api.deezer.com${path}`, { signal: AbortSignal.timeout(20_000) })
      const body = (await res.json()) as T & { error?: { message: string } }
      if (body.error) throw new Error(body.error.message) // hitting the limit also ends up here
      return body
    } catch (e) {
      if (attempt === 5) throw e
      await new Promise((r) => setTimeout(r, attempt * 2000))
    }
  }
}
