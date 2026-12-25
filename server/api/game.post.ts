export default defineEventHandler(async (event): Promise<GameData> => {
  const body = await readBody<{ url?: string }>(event)
  return loadGameData(body?.url)
})
