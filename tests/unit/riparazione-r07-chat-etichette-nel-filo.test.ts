import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Le etichette `sr-only` sono `position:absolute`: senza un antenato posizionato dentro il filo
 * restano nel punto in cui sarebbero finite nel flusso e allungano la pagina. Il filo deve essere `relative`.
 */
describe('la chat tiene le etichette per i lettori di schermo dentro il filo', () => {
  const src = readFileSync(join(process.cwd(), 'app', 'messages', '[id]', 'page.tsx'), 'utf8');

  it('il contenitore role="log" che scorre e\' anche relative', () => {
    const m = src.match(/role="log"[\s\S]*?className="([^"]*)"/);
    expect(m).not.toBeNull();
    const classi = (m as RegExpMatchArray)[1].split(/\s+/);
    expect(classi).toContain('overflow-y-auto');
    expect(classi).toContain('relative');
  });

  it('le etichette sr-only dei messaggi ci sono ancora', () => {
    expect(src).toMatch(/<span className="sr-only">\{mine \? 'Tu: '/);
  });
});
