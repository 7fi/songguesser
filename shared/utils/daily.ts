import type { DailyStreak } from '../types/daily'
import type { GuessResult } from '../types/game'
import { POINTS, STAGES } from './scoring'

export const DAILY_SONGS = 5
export const MAX_DAILY_SCORE = DAILY_SONGS * POINTS[0]!

const HOUR = 60 * 60 * 1000

/** Today's date wherever this runs, as YYYY-MM-DD. Each player's challenge changes at their own midnight. */
export function localDate(now = new Date()): string {
  return new Date(now.getTime() - now.getTimezoneOffset() * 60 * 1000).toISOString().slice(0, 10)
}

/** Whether it's this date somewhere in the world, so nobody can look up tomorrow's songs. */
export function isTodaySomewhere(date: string, now = Date.now()): boolean {
  return [-12, 0, 14].some((offset) => new Date(now + offset * HOUR).toISOString().slice(0, 10) === date)
}

/** How a song in typing mode stands after these guesses. */
export function songResult(guesses: GuessResult[]): { over: boolean; won: boolean; points: number } {
  const won = guesses.at(-1)?.kind === 'correct'
  return { won, over: won || guesses.length >= STAGES.length, points: won ? POINTS[guesses.length - 1]! : 0 }
}

function dayBefore(date: string): string {
  return new Date(Date.parse(date) - 24 * HOUR).toISOString().slice(0, 10)
}

/** The streak after finishing the challenge for `date`. Counting the same day again changes nothing. */
export function extendStreak(streak: DailyStreak | null, date: string): DailyStreak {
  if (streak && date <= streak.last) return streak
  const days = streak?.last === dayBefore(date) ? streak.days + 1 : 1
  return { last: date, days, best: Math.max(days, streak?.best ?? 0) }
}

/** Length of the streak as of `today`: still alive if today's challenge isn't done yet, but 0 once a day was missed. */
export function streakDays(streak: DailyStreak | null, today: string): number {
  return streak && streak.last >= dayBefore(today) ? streak.days : 0
}

const SQUARES = { skip: '⬛', wrong: '🟥', correct: '🟩' }

/** A result to post, with a row per song and a square per clip length. Doesn't give any songs away. */
export function dailyShareText(date: string, guesses: GuessResult[][], streak: number, url: string): string {
  const day = new Date(date).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' })
  const score = guesses.reduce((sum, g) => sum + songResult(g).points, 0)
  return [
    `Song Guesser · ${day}`,
    `${score}/${MAX_DAILY_SCORE}${streak > 1 ? ` · 🔥 ${streak}-day streak` : ''}`,
    ...guesses.map((g) => STAGES.map((_, i) => (g[i] ? SQUARES[g[i].kind] : '⬜')).join('')),
    url,
  ].join('\n')
}
