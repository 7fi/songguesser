/** Load the songs behind a Spotify playlist or artist link. Throws a user-friendly error if that fails. */
export async function loadGameData(url: string | undefined): Promise<GameData> {
  if (!url) throw createError({ statusCode: 400, message: 'Paste a Spotify link first.' })

  const { type, id } = parseSpotifyUrl(url)
  const data = type === 'playlist' ? await getPlaylist(id) : await getArtist(id)

  if (data.tracks.length < 2) {
    throw createError({ statusCode: 422, message: 'Not enough tracks found to play a game.' })
  }
  return data
}
