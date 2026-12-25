/** Whether sharing opens the phone's share menu rather than copying. */
export function hasShareMenu(): boolean {
  return 'share' in navigator && matchMedia('(pointer: coarse)').matches
}

/** Open the share menu on phones, or copy the text everywhere else. True if it was copied. */
export async function shareText(text: string): Promise<boolean> {
  if (hasShareMenu()) {
    await navigator.share({ text }).catch(() => {}) // also "fails" when the menu is closed again
    return false
  }
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // The clipboard API is unavailable on plain http
    const area = document.createElement('textarea')
    area.value = text
    area.style.position = 'fixed'
    document.body.appendChild(area)
    area.select()
    const copied = document.execCommand('copy')
    area.remove()
    return copied
  }
}
