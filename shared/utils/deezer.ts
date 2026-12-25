/** Songs found through Deezer get ids like `dz3135556`, so they can't be mistaken for Spotify's. */
export function isDeezerId(id: string): boolean {
  return /^dz\d{1,18}$/.test(id)
}
