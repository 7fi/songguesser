/** Clip lengths (seconds) for typing with growing clips. */
export const STAGES = [0.1, 0.5, 1, 3, 10, 30]

/** Points for getting it at each clip length. */
export const POINTS = [6, 5, 4, 3, 2, 1]

const MAX_SPEED_POINTS = 1000
const MIN_SPEED_POINTS = 200

/** When the song plays for everyone at once: full points for an instant answer, falling steadily to the minimum at the buzzer. */
export function speedPoints(elapsedMs: number, durationMs: number): number {
  const t = Math.min(1, Math.max(0, elapsedMs / durationMs))
  return Math.round(MAX_SPEED_POINTS - (MAX_SPEED_POINTS - MIN_SPEED_POINTS) * t)
}
