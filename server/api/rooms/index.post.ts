import { createRoom } from '../../rooms/handle'

export default defineEventHandler(async (event) => {
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = randomCode()
    if (await createRoom(event, code)) return { code }
  }
  throw createError({ statusCode: 503, message: 'Couldn’t create a room. Please try again.' })
})

function randomCode(): string {
  const n = ROOM_CODE_ALPHABET.length
  let code = ''
  while (code.length < ROOM_CODE_LENGTH) {
    const [byte] = crypto.getRandomValues(new Uint8Array(1))
    if (byte! < 256 - (256 % n)) code += ROOM_CODE_ALPHABET[byte! % n] // skip the uneven tail so letters stay equally likely
  }
  return code
}
