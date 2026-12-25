/// <reference types="@cloudflare/workers-types" />
import { DurableObject } from 'cloudflare:workers'
import type { GameData, Track } from '../../shared/types/game'
import { CLOSE_NOT_FOUND, ROOM_PING, ROOM_PONG } from '../../shared/utils/room'
import { Room, newRoomState, type RoomConnection, type RoomState } from '../rooms/room'
import { findDecoys, findPreview } from '../utils/deezer'
import { hits } from '../utils/hits'

/** Tracks are stored in chunks, since a single stored value can't exceed 2 MB. */
const TRACKS_PER_CHUNK = 1000

/**
 * One Durable Object per room, named by its code. Uses hibernating WebSockets and alarms, so an idle room costs
 * nothing: Cloudflare can evict it from memory and rebuild it from storage on the next message.
 */
export class GameRoom extends DurableObject {
  private room: Room | null = null
  private wrappers = new WeakMap<WebSocket, RoomConnection>()

  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env as never)
    // Answered by Cloudflare without waking the room
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(ROOM_PING, ROOM_PONG))
    ctx.blockConcurrencyWhile(async () => {
      const state = await ctx.storage.get<RoomState>('state')
      if (!state) return
      const chunks = await ctx.storage.list<Track[]>({ prefix: 'tracks:' })
      this.room = this.open(state, [...chunks.values()].flat())
    })
  }

  // RPC, called from the HTTP routes ----------------------------------------

  create(code: string): boolean {
    if (this.room) return false
    this.room = this.open(newRoomState(code), [])
    return true
  }

  exists(): boolean {
    return !!this.room
  }

  isHost(token: string): boolean {
    return this.room?.isHost(token) ?? false
  }

  setPlaylist(token: string, data: GameData) {
    return this.room?.setPlaylist(token, data) ?? 'forbidden'
  }

  // WebSocket + alarm events ------------------------------------------------

  override async fetch(): Promise<Response> {
    const { 0: client, 1: server } = new WebSocketPair()
    if (this.room) {
      this.ctx.acceptWebSocket(server)
    } else {
      // Accept, then close: browsers can't read the status of a rejected upgrade
      server.accept()
      server.close(CLOSE_NOT_FOUND, 'Room not found')
    }
    return new Response(null, { status: 101, webSocket: client })
  }

  override async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer) {
    if (typeof data === 'string') await this.room?.onMessage(this.wrap(ws), data)
  }

  override async webSocketClose(ws: WebSocket) {
    ws.close() // finish the closing handshake, or the browser waits 10s before it reconnects
    this.room?.onClose(this.wrap(ws))
  }

  override async webSocketError(ws: WebSocket) {
    this.room?.onClose(this.wrap(ws))
  }

  override async alarm() {
    await this.room?.onAlarm()
  }

  // -------------------------------------------------------------------------

  private open(state: RoomState, tracks: Track[]): Room {
    const { storage } = this.ctx
    const room = new Room(state, tracks, {
      connections: () => this.ctx.getWebSockets().map((ws) => this.wrap(ws)),
      save: (s) => void storage.put('state', s),
      saveTracks: (all) => {
        storage.transactionSync(() => {
          for (const key of [...storage.kv.list({ prefix: 'tracks:' })].map(([k]) => k)) storage.kv.delete(key)
          for (let i = 0; i * TRACKS_PER_CHUNK < all.length; i++) {
            const key = `tracks:${String(i).padStart(4, '0')}`
            storage.kv.put(key, all.slice(i * TRACKS_PER_CHUNK, (i + 1) * TRACKS_PER_CHUNK))
          }
        })
      },
      setAlarm: (at) => void (at === null ? storage.deleteAlarm() : storage.setAlarm(at)),
      destroy: () => {
        this.room = null
        void storage.deleteAlarm()
        void storage.deleteAll()
      },
      hits,
      findPreview: (t) => findPreview({ id: t.id, isrc: t.isrc, name: t.name, artist: t.artists[0] ?? '' }),
      findDecoys,
    })
    room.resume()
    return room
  }

  /** The player id lives in the socket's attachment so it survives hibernation. */
  private wrap(ws: WebSocket): RoomConnection {
    let conn = this.wrappers.get(ws)
    if (!conn) {
      conn = {
        get playerId() {
          return (ws.deserializeAttachment() as string | null) ?? null
        },
        set playerId(id) {
          ws.serializeAttachment(id)
        },
        send: (data) => ws.send(data),
        close: (code, reason) => ws.close(code, reason),
      }
      this.wrappers.set(ws, conn)
    }
    return conn
  }
}
