import { describe, expect, it } from 'vitest'
import { withoutRepeats } from '../scripts/deezer'
import hits from '../server/data/hits.json'

describe('artists of a song', () => {
  it('lists a duo or its members, not both', () => {
    expect(withoutRepeats(['Macklemore', 'Ryan Lewis', 'Macklemore & Ryan Lewis', 'Ray Dalton'])).toEqual(['Macklemore', 'Ryan Lewis', 'Ray Dalton'])
    expect(withoutRepeats(['Macklemore & Ryan Lewis', 'Macklemore', 'Ryan Lewis', 'Wanz'])).toEqual(['Macklemore & Ryan Lewis', 'Wanz'])
    expect(withoutRepeats(['DJ Khaled', 'Rihanna', 'Rihanna & Bryson Tiller', 'Bryson Tiller'])).toEqual(['DJ Khaled', 'Rihanna', 'Bryson Tiller'])
  })

  it('keeps similar names that aren’t repeats', () => {
    expect(withoutRepeats(['Prince', 'Prince And The Revolution'])).toEqual(['Prince', 'Prince And The Revolution'])
    expect(withoutRepeats(['嵐', 'Ye', '!!!'])).toEqual(['嵐', 'Ye', '!!!'])
  })

  it('has everyone on the hits, main artist first', () => {
    const artistsOf = (title: string) => hits.songs.find((s) => s[1] === title)![2]
    expect(artistsOf('Die With A Smile')).toEqual(['Lady Gaga', 'Bruno Mars'])
    expect(artistsOf('One Dance')).toEqual(['Drake', 'Wizkid', 'Kyla'])
  })
})
