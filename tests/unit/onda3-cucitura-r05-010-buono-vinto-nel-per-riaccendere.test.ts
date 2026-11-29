import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * CUC-R05-010 — Sui buoni regalo la contestazione va in una sola direzione: se MyCity vince, il
 * buono annullato all'apertura non torna da solo (lib/stripe/webhook/contestazione-buoni.ts avvisa
 * gli amministratori «va riattivato a mano»). La riattivazione automatica vuole una funzione nuova
 * del database e la vendita dei buoni oggi è spenta: resta nel «Per riaccendere» di
 * BUONI_REGALO_IN_VENDITA, e chi riaccende la vendita lo deve leggere lì, non solo in un commento
 * del gestore delle contestazioni.
 */

const leggi = (f: string) => readFileSync(join(process.cwd(), f), 'utf8');

function notaDi(nome: string): string {
  const src = leggi('lib/funzioni-al-lancio.ts');
  const fine = src.indexOf(`export const ${nome}`);
  expect(fine, `${nome} in lib/funzioni-al-lancio.ts`).toBeGreaterThan(-1);
  const inizio = src.lastIndexOf('/**', fine);
  return src.slice(inizio, fine).replace(/\s*\*\s*/g, ' ');
}

describe('CUC-R05-010 — il buono vinto in contestazione è nel «Per riaccendere» della vendita', () => {
  it('BUONI_REGALO_IN_VENDITA nomina la riattivazione automatica del buono vinto, chi la chiama e chi la fa oggi', () => {
    const nota = notaDi('BUONI_REGALO_IN_VENDITA');
    const dopo = nota.slice(nota.indexOf('Per riaccendere:'));
    expect(nota).toMatch(/Per riaccendere:/);
    expect(dopo).toMatch(/riattivazione automatica del buono/);
    expect(dopo).toMatch(/contestazione quando MyCity vince/);
    expect(dopo).toMatch(/lib\/stripe\/webhook\/dispute\.ts/);
    expect(dopo).toMatch(/contestazione-buoni\.ts/);
  });

  it('il gestore delle contestazioni rimanda a quel «Per riaccendere» e intanto avvisa gli admin', () => {
    const src = leggi('lib/stripe/webhook/contestazione-buoni.ts');
    expect(src).toMatch(/«Per\s+\*?\s*riaccendere» di BUONI_REGALO_IN_VENDITA/);
    expect(src).toMatch(/Va riattivato a mano/);
  });
});
