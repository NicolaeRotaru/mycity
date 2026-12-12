import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = process.cwd()
const css = readFileSync(join(ROOT, 'app', 'globals.css'), 'utf8')
const tw = readFileSync(join(ROOT, 'tailwind.config.ts'), 'utf8')

describe('R08 animazioni: pulseSoft non è definito due volte con corpi diversi', () => {
  it('globals.css non ridefinisce pulseSoft (che è il battito di opacità di tailwind)', () => {
    expect(css).not.toMatch(/@keyframes\s+pulseSoft\b/)
    expect(css).not.toMatch(/animation:\s*pulseSoft\b/)
  })
  it('il pallino .dot-live usa il suo anello che cresce e svanisce', () => {
    const m = css.match(/\.dot-live::after\s*\{[\s\S]*?animation:\s*([A-Za-z0-9_-]+)/)
    expect(m?.[1]).toBe('dotLivePulse')
    expect(css).toMatch(/@keyframes dotLivePulse\s*\{[\s\S]*?scale\(1\.6\)/)
  })
  it('animate-pulse-soft resta il battito soft di opacità di tailwind', () => {
    expect(tw).toMatch(/'pulse-soft':\s*'pulseSoft /)
    expect(tw).toMatch(/pulseSoft:\s*\{[\s\S]*?opacity: '0\.6'/)
  })
})
