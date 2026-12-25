import type { Track } from '../../shared/types/game'

const DAY = 24 * 60 * 60 * 1000
/** The first challenge. Changing this changes every day's songs. */
const FIRST_DAY = Date.parse('2026-12-25')

/**
 * One song from each group, the same for everyone on a given date. Each group is gone through in a fixed order, so a song
 * only comes back once its whole group has been used. The order depends on nothing but the songs' ids, so updating the
 * hits moves the schedule by a few days at most instead of reshuffling it.
 */
export function pickDaily(groups: Track[][], date: string): Track[] {
  const day = Math.max(0, (Date.parse(date) - FIRST_DAY) / DAY)
  const picked: Track[] = []
  for (const group of groups) {
    const order = group.map((track) => ({ track, key: hash(track.id) })).sort((a, b) => a.key - b.key)
    const at = (i: number) => order[i % order.length]!.track
    let track = at(day)
    // Never the same artist twice in a day. The replacement comes from half the group away, so it isn't also tomorrow's song.
    for (let i = 0; i < order.length && picked.some((p) => p.artists[0] === track.artists[0]); i++) {
      track = at(day + (order.length >> 1) + i)
    }
    picked.push(track)
  }
  return picked
}

/** Scrambles an id into a number that looks random but never changes. */
function hash(id: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193)
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return (h ^ (h >>> 16)) >>> 0
}
