import { localRooms } from '../../../rooms/local'
import type { LocalRoom } from '../../../rooms/local'
import type { RoomConnection } from '../../../rooms/room'

// Room socket for `nuxt dev` and Node hosting. On Cloudflare, server/cloudflare/entry.ts handles this path instead.
const sockets = new Map<string, { room: LocalRoom; conn: RoomConnection }>()

export default defineWebSocketHandler({
  open(peer) {
    const code = new URL(peer.request!.url!, 'http://localhost').pathname.split('/').at(-2) ?? ''
    const room = localRooms.get(code)
    if (!room) return peer.close(CLOSE_NOT_FOUND, 'Room not found')
    const conn: RoomConnection = {
      playerId: null,
      send: (data) => void peer.send(data),
      close: (c, reason) => peer.close(c, reason),
    }
    room.connections.add(conn)
    sockets.set(peer.id, { room, conn })
  },
  message(peer, message) {
    const s = sockets.get(peer.id)
    return s?.room.onMessage(s.conn, message.text())
  },
  close(peer) {
    const s = sockets.get(peer.id)
    sockets.delete(peer.id)
    s?.room.onClose(s.conn)
  },
})
