export default defineEventHandler(async (event) => {
  const q = getQuery(event)
  const name = String(q.name ?? '')
  const artist = String(q.artist ?? '')
  if (!name) throw createError({ statusCode: 400, message: 'name is required' })

  const previewUrl = await findPreview({ id: q.id ? String(q.id) : undefined, isrc: q.isrc ? String(q.isrc) : undefined, name, artist })
  return { previewUrl }
})
