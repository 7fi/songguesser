// Proxies Deezer preview mp3s so the browser can fetch() + decodeAudioData() them without CORS issues.
export default defineEventHandler(async (event) => {
  const raw = String(getQuery(event).url ?? '')
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw createError({ statusCode: 400, message: 'Invalid url' })
  }
  if (url.protocol !== 'https:' || !(url.hostname === 'dzcdn.net' || url.hostname.endsWith('.dzcdn.net'))) {
    throw createError({ statusCode: 403, message: 'Only Deezer preview URLs are allowed' })
  }

  const res = await fetch(url)
  if (!res.ok || !res.body) throw createError({ statusCode: 502, message: `Upstream ${res.status}` })

  setResponseHeader(event, 'Content-Type', res.headers.get('content-type') ?? 'audio/mpeg')
  setResponseHeader(event, 'Cache-Control', 'private, max-age=3600')
  return sendStream(event, res.body)
})
