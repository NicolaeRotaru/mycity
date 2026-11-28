import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { APP_INSTALLABILE_ACCESA } from '@/lib/funzioni-al-lancio';

/**
 * CUC-R05-005 — Il manifest non ha le schermate per la finestra d'installazione (screenshots
 * narrow e wide). Servono due foto vere del sito, che da qui non si possono fare: finché
 * l'app installabile è spenta la finestra non compare, ma chi la riaccende deve saperlo.
 * Il «Per riaccendere» dell'interruttore lo dice, e l'interruttore acceso senza le due
 * schermate nel manifest fa diventare rossa questa prova.
 */

const radice = process.cwd();
const leggi = (f: string) => readFileSync(join(radice, f), 'utf8');

/** Il commento JSDoc subito sopra `export const <nome>`. */
function notaDi(nome: string): string {
  const src = leggi('lib/funzioni-al-lancio.ts');
  const fine = src.indexOf(`export const ${nome}`);
  expect(fine, `${nome} in lib/funzioni-al-lancio.ts`).toBeGreaterThan(-1);
  const inizio = src.lastIndexOf('/**', fine);
  return src.slice(inizio, fine).replace(/\s*\*\s*/g, ' ');
}

type Schermata = { src?: string; sizes?: string; type?: string; form_factor?: string };

describe('CUC-R05-005 — l’app installabile si riaccende con le schermate nel manifest', () => {
  it('il «Per riaccendere» di APP_INSTALLABILE_ACCESA nomina le schermate narrow e wide del manifest', () => {
    const nota = notaDi('APP_INSTALLABILE_ACCESA');
    expect(nota).toMatch(/Per riaccendere:/);
    const dopo = nota.slice(nota.indexOf('Per riaccendere:'));
    expect(dopo).toMatch(/schermate/);
    expect(dopo).toMatch(/narrow/);
    expect(dopo).toMatch(/wide/);
    expect(dopo).toMatch(/public\/manifest\.json/);
  });

  it('acceso solo se il manifest ha una schermata narrow e una wide, in PNG', () => {
    const manifest = JSON.parse(leggi('public/manifest.json')) as { screenshots?: Schermata[] };
    const schermate = manifest.screenshots ?? [];
    const ha = (forma: string) =>
      schermate.some((s) => s.form_factor === forma && s.type === 'image/png' && !!s.src && /^\d+x\d+$/.test(s.sizes ?? ''));
    const pronte = ha('narrow') && ha('wide');
    // Oggi spento e senza schermate: va bene. Acceso senza schermate: la finestra
    // d'installazione di Chrome resta quella povera, e questa prova lo ferma.
    expect(APP_INSTALLABILE_ACCESA && !pronte, 'APP_INSTALLABILE_ACCESA acceso ma public/manifest.json senza screenshots narrow e wide').toBe(false);
  });
});
