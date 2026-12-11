import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { giornoPiacenza, inizioGiornoPiacenza } from '@/lib/tempo-piacenza';

afterEach(() => vi.useRealTimers());

describe('la giornata del fattorino parte dalla mezzanotte di Piacenza', () => {
  it("a cavallo della mezzanotte (23:30 UTC = 00:30 a Roma) l'inizio e' la mezzanotte di Roma", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-10T23:30:00Z'));
    expect(inizioGiornoPiacenza(giornoPiacenza()).toISOString()).toBe('2026-12-10T23:00:00.000Z');
    vi.setSystemTime(new Date('2026-07-10T22:30:00Z'));
    expect(inizioGiornoPiacenza(giornoPiacenza()).toISOString()).toBe('2026-07-10T22:00:00.000Z');
  });

  it('la bacheca del fattorino calcola «oggi» cosi\' e non con la mezzanotte del telefono', () => {
    const src = readFileSync(join(process.cwd(), 'app', 'rider', 'page.tsx'), 'utf8');
    expect(src).toContain('inizioGiornoPiacenza(giornoPiacenza())');
    expect(src).not.toMatch(/setHours\(0,\s*0,\s*0,\s*0\)/);
  });
});
