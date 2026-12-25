const STORAGE_KEY = 'song-guesser:high-scores'

type HighScores = Partial<Record<Difficulty, number>>

/** Your best game of hits on this difficulty, or 0 without one. */
export function readHighScore(difficulty: Difficulty): number {
  return readStorage<HighScores>(STORAGE_KEY)?.[difficulty] ?? 0
}

/** Save the score if it beats your best on this difficulty. */
export function saveHighScore(difficulty: Difficulty, score: number) {
  if (score <= readHighScore(difficulty)) return
  writeStorage(STORAGE_KEY, { ...readStorage<HighScores>(STORAGE_KEY), [difficulty]: score } satisfies HighScores)
}
