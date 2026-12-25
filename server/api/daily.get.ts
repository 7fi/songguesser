export default defineEventHandler((event): DailyChallenge => {
  const date = String(getQuery(event).date ?? '')
  if (!isTodaySomewhere(date)) {
    throw createError({ statusCode: 400, message: 'Couldn’t find today’s challenge. Check that your device’s date is right.' })
  }
  setHeader(event, 'cache-control', 'public, max-age=3600')
  return { date, tracks: pickDaily(dailyGroups(), date) }
})

/** All hits in five groups, each with fewer streams than the one before: one per difficulty, with Impossible split in two. */
function dailyGroups(): Track[][] {
  const all = hits.list('impossible')
  const [easy, medium, hard] = [hits.list('easy').length, hits.list('medium').length, hits.list('hard').length]
  const ends = [easy, medium, hard, Math.floor((hard + all.length) / 2), all.length]
  return ends.map((end, i) => all.slice(ends[i - 1] ?? 0, end))
}
