import { getRoom } from '../../../rooms/handle'

/** Lets the join form say "no such room" before leaving the page. */
export default defineEventHandler(async (event) => {
  const code = normalizeRoomCode(getRouterParam(event, 'code') ?? '')
  return { exists: isRoomCode(code) && !!(await getRoom(event, code)) }
})
