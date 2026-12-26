import { describe, expect, it } from 'vitest'
import { isSpanishText } from '../scripts/spanish'

describe('isSpanishText', () => {
  it('recognises Spanish', () => {
    expect(isSpanishText('Yo no sé qué hacer cuando tú no estás, pero los días pasan y las noches son muy largas')).toBe(true)
  })
  it('ignores a few Spanish words in an English song', () => {
    expect(isSpanishText('I want to dance with you all of the night, mi amor, and you know that it is the last one, y nada más')).toBe(false)
  })
  it('tells Portuguese and Italian apart from Spanish', () => {
    expect(isSpanishText('Eu não sei o que fazer com você, mas os dias passam e uma noite sem o meu amor não acaba')).toBe(false)
    expect(isSpanishText('Non so che cosa fare quando non ci sei, ma i giorni passano e la notte è lunga con il mio cuore')).toBe(false)
  })
})
