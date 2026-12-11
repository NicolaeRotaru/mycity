import { describe, it, expect } from 'vitest'
import { oggettoConArticolo } from '@/lib/admin/segnalazioni-testi'

describe('R08 segnalazioni: ogni tipo ha il suo articolo', () => {
  it.each([
    ['prodotto', 'un prodotto'],
    ['negozio', 'un negozio'],
    ['recensione', 'una recensione'],
    ['messaggio', 'un messaggio'],
    ['domanda', 'una domanda'],
  ])('%s → %s', (tipo, atteso) => {
    expect(oggettoConArticolo(tipo)).toBe(atteso)
  })
})
