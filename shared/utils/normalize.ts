/** Lowercase, strip accents and punctuation. Used for search matching. */
export function normalizeText(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ') // keep letters of every script, or all Korean titles would look the same
    .trim()
}

const VERSION_SUFFIX =
  /\s*(?:-\s+|\(|\[)\s*(?:[^)\]]*\b(?:remaster(?:ed)?|live|version|edit|mix|remix|mono|stereo|demo|acoustic|deluxe|bonus|feat\.?|ft\.?|with|from|explicit|clean|radio|instrumental|extended|slowed|sped)\b[^)\]]*)(?:\)|\])?\s*$/i

/** Strip "- Remastered 2011", "(feat. X)", "[Live]" etc. so versions of a song compare equal. */
export function normalizeTitle(title: string): string {
  let t = title
  // Repeatedly strip trailing version decorations
  for (let i = 0; i < 3; i++) {
    const next = t.replace(VERSION_SUFFIX, '')
    if (next === t || !next.trim()) break
    t = next
  }
  return normalizeText(t)
}

export function sameSong(a: Track, b: Track): boolean {
  if (a.id === b.id) return true
  return (
    normalizeTitle(a.name) === normalizeTitle(b.name) &&
    normalizeText(a.artists[0] ?? '') === normalizeText(b.artists[0] ?? '')
  )
}
