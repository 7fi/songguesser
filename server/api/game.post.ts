export default defineEventHandler(async (event): Promise<GameData> => {
  const body = await readBody<{ url?: string }>(event)
  if (!body?.url) throw createError({ statusCode: 400, message: 'Paste a Spotify link first.' })

  const { type, id } = parseSpotifyUrl(body.url)
  const data = type === 'playlist' ? await getPlaylist(id) : await getArtist(id)

  if (data.tracks.length < 2) {
    throw createError({ statusCode: 422, message: 'Not enough tracks found to play a game.' })
  }
  return data
})
