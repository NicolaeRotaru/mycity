import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * CUC-R05-009 — La consegna da 3 € aveva ancora un terzo nome nella home: la scheda del negozio
 * (components/home/HeroStoreCard.tsx) scriveva «Consegna a casa» accanto a «all'ora che scegli»,
 * mentre carrello, cassa, pagina dell'ordine e Stripe dicono «Consegna MyCity» (VOCE_CONSEGNA in
 * lib/promesse-pubbliche.ts). E la scheda dell'ordine in Admin aveva un quarto nome, «Consegna a
 * domicilio». Chi legge due nomi pensa a due costi: qui il nome lo prendono dalla costante.
 */

const leggi = (f: string) => readFileSync(join(process.cwd(), f), 'utf8');
/** Il testo senza i commenti: un nome vecchio citato in una nota non è un nome mostrato. */
const senzaCommenti = (t: string) =>
  t
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');

describe('CUC-R05-009 — la consegna ha un nome solo anche in home e in Admin', () => {
  it.each([
    ['components/home/HeroStoreCard.tsx'],
    ['app/admin/orders/[id]/page.tsx'],
  ])('%s non chiama la consegna «a casa» o «a domicilio»', (file) => {
    const src = senzaCommenti(leggi(file));
    expect(src).not.toMatch(/Consegna a casa/);
    expect(src).not.toMatch(/Consegna a domicilio/);
  });

  it('la scheda del negozio in home scrive la voce dalla costante, accanto a «all’ora che scegli»', () => {
    const src = senzaCommenti(leggi('components/home/HeroStoreCard.tsx'));
    expect(src).toMatch(/import \{ VOCE_CONSEGNA \} from '@\/lib\/promesse-pubbliche';/);
    expect(src).toMatch(
      /<span className="text-ink-500">\{VOCE_CONSEGNA\}<\/span>\s*<span className="font-semibold text-ink-900">all&apos;ora che scegli<\/span>/,
    );
  });

  it('la scheda dell’ordine in Admin chiama il modo con lo stesso nome', () => {
    const src = senzaCommenti(leggi('app/admin/orders/[id]/page.tsx'));
    expect(src).toMatch(/import \{ VOCE_CONSEGNA \} from '@\/lib\/promesse-pubbliche';/);
    expect(src).toMatch(/o\.pickup_in_store \? 'Ritiro in negozio' : VOCE_CONSEGNA/);
  });
});
