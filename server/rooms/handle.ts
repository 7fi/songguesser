import type { H3Event } from 'h3'
import type { GameData } from '../../shared/types/game'
import type { GameRoom } from '../cloudflare/GameRoom'
import { createLocalRoom, localRooms } from './local'

/** The room operations available to HTTP routes. Gameplay goes over the room's WebSocket instead. */
export interface RoomHandle {
  isHost(token: string): Promise<boolean>
  setPlaylist(token: string, data: GameData): Promise<'ok' | 'forbidden' | 'in-game'>
}

/** Rooms are Durable Objects on Cloudflare, and plain in-memory objects everywhere else. */
function durableRoom(event: H3Event, code: string) {
  const rooms = event.context.cloudflare?.env?.ROOMS as DurableObjectNamespace<GameRoom> | undefined
  return rooms?.get(rooms.idFromName(code))
}

export async function createRoom(event: H3Event, code: string): Promise<boolean> {
  const durable = durableRoom(event, code)
  return durable ? await durable.create(code) : createLocalRoom(code)
}

export async function getRoom(event: H3Event, code: string): Promise<RoomHandle | null> {
  const durable = durableRoom(event, code)
  if (!durable) return localRooms.get(code) ?? null
  if (!(await durable.exists())) return null
  return {
    isHost: async (token) => await durable.isHost(token),
    setPlaylist: async (token, data) => await durable.setPlaylist(token, data),
  }
}
