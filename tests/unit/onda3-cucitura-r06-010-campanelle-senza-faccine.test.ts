import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FACCINA_IN_TESTA, stringheConFaccinaInTesta, titoliDelFile } from './aiuti/titoli-degli-avvisi';

/**
 * Onda 3 · CUC-R06-010 — Nella campanella metà degli avvisi cominciava con una faccina e metà no.
 *
 * Restavano, nei file liberati dal giro 2: le campanelle della moderazione («✅ Profilo approvato»,
 * «❌ Richiesta non approvata», «⏸️ Negozio sospeso»), quelle del reso che avanza o si decide
 * («📦 Reso: merce in viaggio», «✓ Reso approvato», «✕ Reso rifiutato», «↩ Il cliente ha ritirato…»,
 * «⚠️ Reso bloccato…»), e il grilletto del database del SOS (migrazione 037: «🆘 SOS RIDER»).
 * I gestori Stripe sono in onda3-cucitura-r13-025; restano i file del giro 3 (vedi la guardia
 * onda3-cucitura-r06-010-nessun-avviso-comincia-con-una-faccina).
 */

const RADICE = process.cwd();
const ROTTE = [
  'app/api/admin/users/[id]/moderate/route.ts',
  'app/api/returns/[id]/avanza/route.ts',
  'app/api/returns/[id]/decide/route.ts',
];

describe('CUC-R06-010 · le campanelle di moderazione e reso senza faccine', () => {
  for (const f of ROTTE) {
    it(f, () => {
      expect(stringheConFaccinaInTesta(join(RADICE, f)).map(([t, r]) => `${r}: «${t}»`)).toEqual([]);
    });
  }

  it('i titoli ci sono ancora, solo senza faccina', () => {
    const decide = titoliDelFile(join(RADICE, 'app/api/returns/[id]/decide/route.ts')).map(([t]) => t);
    expect(decide).toEqual(expect.arrayContaining(['Reso approvato', 'Reso rifiutato']));
    const moderazione = readFileSync(join(RADICE, 'app/api/admin/users/[id]/moderate/route.ts'), 'utf8');
    expect(moderazione).toContain("titolo: 'Negozio sospeso'");
    expect(moderazione).toContain("titolo: 'Profilo approvato'");
  });
});

describe('CUC-R06-010 · il grilletto del SOS scrive la campanella senza faccina', () => {
  /** L'ultima definizione di notify_admins_on_sos nell'ordine delle migrazioni. */
  function ultimaDefinizione(): { file: string; corpo: string } {
    const cartella = join(RADICE, 'migrations');
    const conLaFunzione = readdirSync(cartella)
      .filter((f) => f.endsWith('.sql'))
      .sort()
      .filter((f) => /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.notify_admins_on_sos\s*\(/i.test(readFileSync(join(cartella, f), 'utf8')));
    expect(conLaFunzione.length, 'nessuna migrazione definisce la funzione').toBeGreaterThan(0);
    const file = conLaFunzione[conLaFunzione.length - 1];
    const sql = readFileSync(join(cartella, file), 'utf8');
    const inizio = sql.search(/CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.notify_admins_on_sos/i);
    const corpo = sql.slice(inizio, sql.indexOf('$$;', inizio));
    return { file, corpo };
  }

  it('il titolo e il testo della campanella non cominciano con una faccina e dicono «fattorino»', () => {
    const { file, corpo } = ultimaDefinizione();
    const testi = [...corpo.matchAll(/'([^']*)'/g)].map((m) => m[1]);
    expect(testi, file).toContain('SOS RIDER');
    expect(testi.filter((t) => FACCINA_IN_TESTA.test(t)), file).toEqual([]);
    expect(testi.find((t) => /attivato il SOS/.test(t)), file).toMatch(/^Un fattorino /);
  });
});
