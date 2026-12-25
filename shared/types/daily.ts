import type { Track } from './game'

export interface DailyChallenge {
  /** YYYY-MM-DD */
  date: string
  /** Biggest hit first. */
  tracks: Track[]
}

/** Days in a row with the challenge finished, whatever the score. */
export interface DailyStreak {
  /** Date of the last finished challenge. */
  last: string
  days: number
  best: number
}
