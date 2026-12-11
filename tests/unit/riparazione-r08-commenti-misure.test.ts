import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const leggi = (...p: string[]) => readFileSync(join(process.cwd(), ...p), 'utf8')

describe('R08 commenti sulle misure del testo dicono la misura vera', () => {
  it('globals.css: il freno cita text-[13px] come classe fuori dalla scala', () => {
    expect(leggi('app', 'globals.css')).toContain('se domani qualcuno scrive `text-[13px]`')
    expect(leggi('app', 'globals.css')).not.toContain('se domani qualcuno scrive `text-sm`')
  })
  it('Badge.tsx: il valore scritto a mano è text-[10px]', () => {
    const s = leggi('components', 'ui', 'Badge.tsx')
    expect(s).toContain('`text-[10px]`, che è `text-2xs` scritto a mano')
    expect(s).not.toContain('`text-2xs`, che è `text-2xs`')
  })
  it('ProductCard.tsx: il commento dice che era text-[11px]', () => {
    const s = leggi('components', 'ProductCard.tsx')
    expect(s).toContain('Era `text-[11px]`, fuori dalla scala')
    expect(s).not.toContain('Era `text-xs`, fuori dalla scala')
  })
})
