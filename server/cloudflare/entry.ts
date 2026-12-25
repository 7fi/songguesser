/// <reference types="@cloudflare/workers-types" />
// Worker entry for Cloudflare builds: Nitro's own worker, plus the room Durable Object and its WebSocket route.
import nitro from 'nitropack/presets/cloudflare/runtime/cloudflare-module'
import { CLOSE_NOT_FOUND, isRoomCode } from '../../shared/utils/room'
import type { GameRoom } from './GameRoom'

export { GameRoom } from './GameRoom'

interface Env {
  ROOMS: DurableObjectNamespace<GameRoom>
}

// Nitro is typed against a second copy of the Cloudflare types, which TypeScript treats as incompatible with ours
const app = nitro as unknown as { fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> }

export default {
  ...nitro,
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    if (request.headers.get('upgrade')?.toLowerCase() === 'websocket') {
      const code = new URL(request.url).pathname.match(/^\/api\/rooms\/([^/]+)\/ws$/)?.[1]
      if (!code) return new Response('Not found', { status: 404 })
      if (isRoomCode(code)) return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(request)

      const { 0: client, 1: server } = new WebSocketPair()
      server.accept()
      server.close(CLOSE_NOT_FOUND, 'Room not found')
      return new Response(null, { status: 101, webSocket: client })
    }
    return app.fetch(request, env, ctx)
  },
}
