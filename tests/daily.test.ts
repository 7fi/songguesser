import { describe, expect, it } from 'vitest'
import { pickDaily } from '../server/utils/daily'
import type { GuessResult, Track } from '../shared/types/game'
import { dailyShareText, extendStreak, isTodaySomewhere, songResult, streakDays } from '../shared/utils/daily'

const group = (start: number, size: number, artist = (n: number) => `Artist ${n}`): Track[] =>
  Array.from({ length: size }, (_, i) => ({ id: `dz${start + i}`, name: `Song ${start + i}`, artists: [artist(start + i)] }))
const dates = (count: number) => Array.from({ length: count }, (_, i) => new Date(Date.UTC(2026, 11, 25 + i)).toISOString().slice(0, 10))

describe('pickDaily', () => {
  const groups = [group(0, 30), group(100, 40), group(200, 50)]

  it('picks one song per group, in order, and the same ones every time', () => {
    const picked = pickDaily(groups, '2026-12-25')
    expect(picked).toHaveLength(3)
    picked.forEach((t, i) => expect(groups[i]).toContain(t))
    expect(pickDaily(groups, '2026-12-25')).toEqual(picked)
  })

  it('uses a whole group before repeating a song', () => {
    const ids = dates(30).map((d) => pickDaily(groups, d)[0]!.id)
    expect(new Set(ids).size).toBe(30)
  })

  it('never has the same artist twice in a day', () => {
    const shared = [group(0, 30, (n) => `Star ${n % 3}`), group(100, 40, (n) => `Star ${n % 4}`), group(200, 50, (n) => `Star ${n % 5}`)]
    for (const d of dates(60)) expect(new Set(pickDaily(shared, d).map((t) => t.artists[0])).size).toBe(3)
  })

  it('moves the schedule by at most a day when a hit is added', () => {
    const schedule = (songs: Track[]) => dates(30).map((d) => pickDaily([songs], d)[0]!.id)
    const before = schedule(groups[0]!)
    schedule([...groups[0]!, ...group(900, 1)]).forEach((id, i) => {
      expect(['dz900', before[i], before[i - 1]]).toContain(id)
    })
  })
})

describe('isTodaySomewhere', () => {
  it('allows only dates that have started and not ended everywhere', () => {
    const at = Date.parse('2026-12-31T11:00Z')
    expect(['2026-12-30', '2026-12-31', '2027-01-01'].every((d) => isTodaySomewhere(d, at))).toBe(true)
    expect(isTodaySomewhere('2027-01-01', Date.parse('2026-12-31T09:00Z'))).toBe(false)
    for (const d of ['2026-12-29', '2027-01-02', '2026-12-32', '', 'today']) expect(isTodaySomewhere(d, at)).toBe(false)
  })
})

describe('songResult', () => {
  const skip: GuessResult = { kind: 'skip' }
  const correct: GuessResult = { kind: 'correct', track: group(0, 1)[0]! }

  it('scores like typing mode', () => {
    expect(songResult([])).toEqual({ over: false, won: false, points: 0 })
    expect(songResult([correct])).toEqual({ over: true, won: true, points: 6 })
    expect(songResult([skip, skip, correct])).toEqual({ over: true, won: true, points: 4 })
    expect(songResult(Array(5).fill(skip)).over).toBe(false)
    expect(songResult(Array(6).fill(skip))).toEqual({ over: true, won: false, points: 0 })
  })
})

describe('streaks', () => {
  const after = (...dates: string[]) => dates.reduce((s, d) => extendStreak(s, d), null as ReturnType<typeof extendStreak> | null)!

  it('grows on consecutive days, across months and years', () => {
    expect(after('2026-12-30', '2026-12-31', '2027-01-01')).toEqual({ last: '2027-01-01', days: 3, best: 3 })
  })

  it('counts each day once', () => {
    expect(after('2026-12-25', '2026-12-26', '2026-12-26').days).toBe(2)
  })

  it('starts over after a missed day but remembers the best', () => {
    expect(after('2026-12-25', '2026-12-26', '2026-12-28')).toEqual({ last: '2026-12-28', days: 1, best: 2 })
  })

  it('stays alive until a whole day is missed', () => {
    const streak = after('2026-12-25', '2026-12-26')
    expect(['2026-12-26', '2026-12-27', '2026-12-28'].map((d) => streakDays(streak, d))).toEqual([2, 2, 0])
    expect(streakDays(null, '2026-12-26')).toBe(0)
  })
})

describe('dailyShareText', () => {
  it('shows every clip without naming the songs', () => {
    const track = group(0, 1)[0]!
    const [skip, wrong, correct]: GuessResult[] = [{ kind: 'skip' }, { kind: 'wrong', track }, { kind: 'correct', track }]
    const guesses = [[correct!], [skip!, wrong!, correct!], Array(6).fill(skip), [correct!], [correct!]]
    expect(dailyShareText('2026-12-25', guesses, 3, 'https://example.com/daily')).toBe(
      ['Song Guesser · December 25', '22/30 · 🔥 3-day streak', '🟩⬜⬜⬜⬜⬜', '⬛🟥🟩⬜⬜⬜', '⬛⬛⬛⬛⬛⬛', '🟩⬜⬜⬜⬜⬜', '🟩⬜⬜⬜⬜⬜', 'https://example.com/daily'].join('\n'),
    )
    expect(dailyShareText('2026-12-25', guesses, 1, '')).not.toContain('streak')
  })
})
