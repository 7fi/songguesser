export default defineEventHandler((event): GameData => {
  const { difficulty } = getQuery(event)
  if (!isDifficulty(difficulty)) throw createError({ statusCode: 400, message: 'Unknown difficulty.' })
  setHeader(event, 'cache-control', 'public, max-age=3600')
  return { title: hitsTitle(difficulty), type: 'hits', tracks: hits.list(difficulty) }
})
