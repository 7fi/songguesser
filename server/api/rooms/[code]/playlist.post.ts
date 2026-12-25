import { getRoom } from '../../../rooms/handle'

export default defineEventHandler(async (event) => {
  const code = normalizeRoomCode(getRouterParam(event, 'code') ?? '')
  const body = await readBody<{ url?: string; token?: string }>(event)
  const token = String(body?.token ?? '')

  const room = isRoomCode(code) ? await getRoom(event, code) : null
  if (!room) throw createError({ statusCode: 404, message: 'That room no longer exists.' })
  if (!(await room.isHost(token))) throw createError({ statusCode: 403, message: 'Only the host can change the playlist.' })

  const result = await room.setPlaylist(token, await loadGameData(body?.url))
  if (result === 'forbidden') throw createError({ statusCode: 403, message: 'Only the host can change the playlist.' })
  if (result === 'in-game') throw createError({ statusCode: 409, message: 'Finish the current game first.' })
  return { ok: true }
})
