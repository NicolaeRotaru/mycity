import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * 9/12/2026 — «SCRIVI ALL'AD» NON DEVE COPRIRE «SALVA SITO».
 *
 * Il guscio del venditore mette in basso a destra il pulsante «Scrivi all'AD»
 * (prima c'era il Copilot, spento da mesi: per questo il problema non si vedeva).
 * Nell'editor del sito la barra con «Salva sito» è incollata in fondo, a destra.
 * Dal tablet in su il pulsante porta anche la parola, è largo quasi 200 pixel e
 * sta su un livello più alto della barra: se la barra scende fino a 16 pixel dal
 * fondo, il tocco su «Salva sito» apre «Scrivi all'AD» e le modifiche restano
 * non salvate.
 *
 * Come la prova del Copilot sulla modifica in blocco, qui non si apre un browser:
 * si ricostruisce dai sorgenti dove finisce in alto il pulsante e da dove parte la
 * barra, e si guarda se c'è il respiro. Se domani il pulsante si alza o la barra
 * riscende, la prova diventa rossa da sola.
 */

const GUSCIO = readFileSync(join(process.cwd(), 'components/seller/SellerShell.tsx'), 'utf8');
const EDITOR = readFileSync(join(process.cwd(), 'components/seller/site/SiteEditor.tsx'), 'utf8');

/** La scala di Tailwind: 1 = 0.25rem = 4 pixel. */
const PASSO = 4;
/** Il respiro minimo fra il pulsante che galleggia e la barra sopra di lui. */
const RESPIRO = 8;

function misura(classi: string, prefisso: string): number | null {
  const m = classi.match(new RegExp(`(?:^|\\s)${prefisso}-(\\d+(?:\\.\\d+)?)(?:\\s|$)`));
  return m ? Number(m[1]) * PASSO : null;
}

/** Il pulsante «Scrivi all'AD» del guscio: dal suo aria-label fino al </Link>. */
function pulsante(): string {
  const i = GUSCIO.indexOf('aria-label="Scrivi all\'AD"');
  expect(i, 'non trovo più il pulsante «Scrivi all\'AD» nel guscio: la prova va riscritta').toBeGreaterThan(-1);
  return GUSCIO.slice(GUSCIO.lastIndexOf('<', i), GUSCIO.indexOf('</Link>', i));
}

describe('«Scrivi all\'AD» e la barra «Salva sito» dell\'editor del sito', () => {
  const blocco = pulsante();
  const classi = blocco.match(/className="([^"]+)"/)?.[1] ?? '';
  const barra = EDITOR.match(/const saveBar = \(\s*<div className="([^"]+)"/)?.[1] ?? '';

  it('si contendono lo stesso angolo: il pulsante sta sopra la barra', () => {
    expect(classi).toContain('fixed');
    expect(classi).toContain('right-');
    expect(classi).toContain('z-overlay');
    expect(barra, 'non trovo più la barra «Salva sito»: la prova va riscritta').toContain('sticky');
    expect(barra).toContain('justify-end');
  });

  it('dal tablet in su la barra parte sopra la cima del pulsante', () => {
    const alzata = misura(classi, 'bottom') ?? 0;
    const icona = Number(blocco.match(/size=\{(\d+)\}/)?.[1] ?? 0);
    const cima = alzata + (misura(classi, 'py') ?? 0) * 2 + icona;
    const partenza = misura(barra, 'md:bottom');
    expect(icona, 'non leggo più l\'icona del pulsante').toBeGreaterThan(0);
    expect(partenza, 'la barra non dichiara più dove parte dal tablet in su').not.toBeNull();
    expect(
      partenza!,
      `dal tablet in su la barra parte a ${partenza}px dal fondo, ma «Scrivi all'AD» arriva fino a ${cima}px: il tocco su «Salva sito» apre la pagina dell'AD`,
    ).toBeGreaterThanOrEqual(cima + RESPIRO);
  });

  it('sul telefono la barra resta sopra il pulsante', () => {
    const alzata = misura(classi, 'bottom') ?? 0;
    const icona = Number(blocco.match(/size=\{(\d+)\}/)?.[1] ?? 0);
    const cima = alzata + (misura(classi, 'py') ?? 0) * 2 + icona;
    const rem = barra.match(/(?:^|\s)bottom-\[calc\((\d+(?:\.\d+)?)rem/);
    expect(rem, 'la barra non dichiara più dove parte sul telefono').not.toBeNull();
    expect(Number(rem![1]) * 16).toBeGreaterThanOrEqual(cima + RESPIRO);
  });
});
