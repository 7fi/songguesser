/** Clip length for display, e.g. 0.1s or 30s. */
export function formatClip(seconds: number): string {
  return `${Number(seconds.toFixed(1))}s`
}

/** Label for the skip button at a given clip stage. */
export function skipLabel(stage: number): string {
  const next = STAGES[stage + 1]
  return next ? `Skip (+${formatClip(next - STAGES[stage]!)})` : 'Skip (reveal)'
}

/** Readable message from a failed $fetch. */
export function errorMessage(e: unknown): string {
  const err = e as { data?: { message?: string }; message?: string }
  return err?.data?.message ?? err?.message ?? 'Something went wrong.'
}
