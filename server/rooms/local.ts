import type { GameData, Track } from '../../shared/types/game'
import { ROOM_PING, ROOM_PONG } from '../../shared/utils/room'
import { findDecoys, findPreview } from '../utils/deezer'
import { hits } from '../utils/hits'
import { Room, newRoomState, type RoomConnection } from './room'
import type { RoomHandle } from './handle'

const MAX_TIMEOUT = 2 ** 31 - 1

/** A room held in this process's memory. Used by `nuxt dev` and plain Node hosting; gone after a restart. */
export class LocalRoom implements RoomHandle {
  readonly connections = new Set<RoomConnection>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private room: Room

  constructor(code: string, onDestroy: () => void) {
    this.room = new Room(newRoomState(code), [], {
      connections: () => [...this.connections],
      save: () => {},
      saveTracks: () => {},
      setAlarm: (at) => {
        clearTimeout(this.timer)
        if (at !== null) this.timer = setTimeout(() => this.room.onAlarm(), Math.min(Math.max(0, at - Date.now()), MAX_TIMEOUT))
      },
      destroy: () => {
        clearTimeout(this.timer)
        onDestroy()
      },
      hits,
      findPreview: (t: Track) => findPreview({ id: t.id, isrc: t.isrc, name: t.name, artist: t.artists[0] ?? '' }),
      findDecoys,
    })
    this.room.resume()
  }

  onMessage(conn: RoomConnection, data: string) {
    if (data === ROOM_PING) return conn.send(ROOM_PONG)
    return this.room.onMessage(conn, data)
  }

  onClose(conn: RoomConnection) {
    this.connections.delete(conn)
    this.room.onClose(conn)
  }

  async isHost(token: string) {
    return this.room.isHost(token)
  }

  async setPlaylist(token: string, data: GameData) {
    return this.room.setPlaylist(token, data)
  }
}

export const localRooms = new Map<string, LocalRoom>()

export function createLocalRoom(code: string): boolean {
  if (localRooms.has(code)) return false
  localRooms.set(code, new LocalRoom(code, () => localRooms.delete(code)))
  return true
}
