/**
 * Onda 3 · R01-007 — «Se il sito nuovo non risponde si torna indietro col codice ma il database resta avanti».
 *
 * La correzione proposta aveva tre pezzi. Il secondo (il riepilogo che dice di quante migrazioni il
 * database e' avanti, e quali tolgono qualcosa) c'era. Restavano:
 *  ① il cancello sulle migrazioni che TOLGONO: tests/unit/minori-s03-migrazioni-distruttive.test.ts
 *    vede solo DROP COLUMN, DROP TABLE e RENAME scritti per esteso, e solo nei file con un numero
 *    davanti. Passavano `ALTER TABLE x DROP colonna` (COLUMN e' facoltativa), DROP VIEW, DROP FUNCTION,
 *    ALTER COLUMN … TYPE, e qualunque file con un nome nuovo (onda3_…). Qui la regola guarda TUTTI i
 *    file di migrations/, con la sola eccezione delle cinque vecchie gia' applicate in produzione;
 *  ③ la prova a mano scritta («come si verifica che il codice di prima regga lo schema nuovo»): adesso
 *    sta nel riepilogo del ritorno indietro, eseguito qui col passo vero.
 *
 * Un DROP FUNCTION/VIEW/TABLE seguito, nello stesso file, dal CREATE dello stesso nome e' una
 * ricostruzione, non una sottrazione. Le istruzioni scritte dentro una stringa (EXECUTE '…') non si
 * vedono: buco dichiarato.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { esegui, passo, SEGRETI_FINTI, INDIRIZZO_DI_PRIMA } from './_lavoro-di-rilascio';

const MARCATORE = /^--\s*contract:\s*colonna non letta dal codice dal rilascio\s+[0-9a-f]{7,}/im;

/** Le vecchie, gia' applicate in produzione (ferma oltre la 163): non si riscrivono. */
const GIA_APPLICATE = new Set([
  '105_remove_invoicing.sql',
  '114_hardening_radiografia.sql',
  '119_radiografia_18_agosto.sql',
  '134_via_i_resti_della_fatturazione.sql',
  '161_quello_che_il_ripasso_del_9_settembre_aveva_riportato_indietro.sql',
]);

const NOME = String.raw`(?:"[^"]+"|[A-Za-z_][\w$]*)`;
const QUALIFICATO = String.raw`${NOME}(?:\.${NOME})?`;

function senzaCommenti(t: string): string {
  return t
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .split('\n')
    .map((r) => r.replace(/--.*$/, ''))
    .join('\n');
}
const pulito = (n: string) => n.replace(/"/g, '').toLowerCase().replace(/^public\./, '');

/** Cosa toglie una migrazione a chi la chiama per nome (il codice di prima). Vuoto = niente. */
export function cosaToglie(testo: string): string[] {
  const t = senzaCommenti(testo);
  const trovate: string[] = [];
  const ricreati = new Set<string>();
  const creazioni = new RegExp(String.raw`CREATE\s+(?:OR\s+REPLACE\s+)?(?:MATERIALIZED\s+)?(FUNCTION|VIEW|TABLE)\s+(?:IF\s+NOT\s+EXISTS\s+)?(${QUALIFICATO})`, 'gi');
  for (const m of t.matchAll(creazioni)) ricreati.add(`${m[1].toLowerCase()}:${pulito(m[2])}`);
  const cadute = new RegExp(String.raw`DROP\s+(MATERIALIZED\s+VIEW|VIEW|FUNCTION|TABLE)\s+(?:IF\s+EXISTS\s+)?(${QUALIFICATO})`, 'gi');
  for (const m of t.matchAll(cadute)) {
    const tipo = m[1].toLowerCase().includes('view') ? 'view' : m[1].toLowerCase();
    if (!ricreati.has(`${tipo}:${pulito(m[2])}`)) trovate.push(m[0].replace(/\s+/g, ' '));
  }
  const modifiche = new RegExp(String.raw`ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?${QUALIFICATO}\s+([^;]*)`, 'gi');
  for (const m of t.matchAll(modifiche)) {
    for (const parte of m[1].split(',')) {
      const p = parte.trim();
      if (/^DROP\s+(?!CONSTRAINT\b|DEFAULT\b|NOT\s+NULL\b|IDENTITY\b|EXPRESSION\b)(?:COLUMN\s+)?(?:IF\s+EXISTS\s+)?[A-Za-z_"]/i.test(p)) trovate.push(`ALTER TABLE … ${p}`);
      else if (/^ALTER\s+(?:COLUMN\s+)?\S+\s+(?:SET\s+DATA\s+)?TYPE\b/i.test(p)) trovate.push(`ALTER TABLE … ${p}`);
      else if (/^RENAME\b/i.test(p)) trovate.push(`ALTER TABLE … ${p}`);
    }
  }
  for (const m of t.matchAll(/ALTER\s+(?:FUNCTION|VIEW|MATERIALIZED\s+VIEW)\s+[^;]*?\bRENAME\b/gi)) trovate.push(m[0].replace(/\s+/g, ' '));
  return trovate;
}

describe('R01-007 · ① nessuna migrazione nuova toglie qualcosa senza il marcatore «-- contract:»', () => {
  it('tutte le migrazioni del deposito, qualunque nome abbiano', () => {
    const cartella = join(process.cwd(), 'migrations');
    const colpevoli = readdirSync(cartella)
      .filter((f) => f.endsWith('.sql') && !GIA_APPLICATE.has(f))
      .map((f) => ({ f, testo: readFileSync(join(cartella, f), 'utf8') }))
      .filter(({ testo }) => cosaToglie(testo).length > 0 && !MARCATORE.test(testo))
      .map(({ f, testo }) => `${f}: ${cosaToglie(testo).slice(0, 2).join(' | ')}`);
    expect(colpevoli, 'prima si smette di leggere, in un rilascio; si toglie in quello dopo, col marcatore').toEqual([]);
  });

  it('le cinque eccezioni tolgono davvero qualcosa (se una non lo fa piu’, va tolta dall’elenco)', () => {
    for (const f of GIA_APPLICATE) expect(cosaToglie(readFileSync(join(process.cwd(), 'migrations', f), 'utf8')), f).not.toEqual([]);
  });

  it('la regola vede le forme che il cancello di prima lasciava passare', () => {
    expect(cosaToglie('ALTER TABLE public.orders DROP rider_note;')).toHaveLength(1);
    expect(cosaToglie('ALTER TABLE public.orders DROP IF EXISTS rider_note, ADD COLUMN x int;')).toHaveLength(1);
    expect(cosaToglie('DROP VIEW IF EXISTS public.seller_storefronts;')).toHaveLength(1);
    expect(cosaToglie('DROP MATERIALIZED VIEW public.classifica;')).toHaveLength(1);
    expect(cosaToglie('DROP FUNCTION public.next_invoice_number();')).toHaveLength(1);
    expect(cosaToglie('ALTER TABLE public.orders ALTER COLUMN total_price TYPE integer;')).toHaveLength(1);
    expect(cosaToglie('ALTER TABLE public.orders RENAME COLUMN a TO b;')).toHaveLength(1);
    expect(cosaToglie('ALTER FUNCTION public.f(int) RENAME TO g;')).toHaveLength(1);
    expect(cosaToglie('ALTER TABLE orders DROP COLUMN "Nome Strano";')).toHaveLength(1);
  });

  it('e lascia passare quello che non toglie niente a chi chiama per nome', () => {
    expect(cosaToglie('ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS x_check;')).toEqual([]);
    expect(cosaToglie('ALTER TABLE public.orders ALTER COLUMN a DROP DEFAULT, ALTER COLUMN b DROP NOT NULL;')).toEqual([]);
    expect(cosaToglie('DROP POLICY IF EXISTS p ON public.orders; DROP TRIGGER IF EXISTS t ON public.orders; DROP INDEX IF EXISTS i;')).toEqual([]);
    expect(cosaToglie('DROP FUNCTION IF EXISTS public.f(uuid);\nCREATE OR REPLACE FUNCTION public.f(uuid) RETURNS int AS $$ SELECT 1 $$ LANGUAGE sql;')).toEqual([]);
    expect(cosaToglie('DROP VIEW IF EXISTS public.v;\nCREATE VIEW public.v AS SELECT 1;')).toEqual([]);
    expect(cosaToglie('-- ALTER TABLE public.orders DROP COLUMN x;\n/* DROP TABLE public.orders; */\nSELECT 1;')).toEqual([]);
  });
});

describe('R01-007 · ③ il ritorno indietro scrive come si verifica a mano che il codice di prima regga', () => {
  const PASSO = 'Torna indietro, il sito appena pubblicato non risponde';
  const ritorno = (env: Record<string, string>) => esegui(passo(PASSO), { env: { ...SEGRETI_FINTI, PRECEDENTE: INDIRIZZO_DI_PRIMA, ...env } });

  it('col database avanti: i quattro passi, con cosa cercare nei registri e cosa fare se cade', () => {
    const e = ritorno({ MIGRAZIONI: '1', MIGRAZIONI_ELENCO: '134_via_i_resti_della_fatturazione.sql ' });
    expect(e.uscita, e.stderr).toBe(0);
    expect(e.riepilogo).toMatch(/Come verifichi a mano che il codice di prima regga lo schema nuovo/);
    expect(e.riepilogo).toMatch(/`\/api\/health\/ready`/);
    expect(e.riepilogo).toMatch(/does not exist/);
    expect(e.riepilogo).toMatch(/il carrello fino alla cassa/);
    expect(e.riepilogo).toMatch(/non tornare piu' indietro: si va AVANTI/);
  });

  it('anche quando non sa a quale rilascio tornare (il ritorno va fatto a mano)', () => {
    const e = esegui(passo(PASSO), { env: { ...SEGRETI_FINTI, PRECEDENTE: '', MIGRAZIONI: '2', MIGRAZIONI_ELENCO: '095_cron_heartbeats.sql 105_remove_invoicing.sql ' } });
    expect(e.uscita).not.toBe(0);
    expect(e.riepilogo).toMatch(/Come verifichi a mano/);
  });

  it('senza migrazioni nel giro non manda a cercare un guasto che non puo’ esserci', () => {
    expect(ritorno({ MIGRAZIONI: '0', MIGRAZIONI_ELENCO: '' }).riepilogo).not.toMatch(/Come verifichi a mano/);
    expect(ritorno({ MIGRAZIONI: '', MIGRAZIONI_ELENCO: '' }).riepilogo).not.toMatch(/Come verifichi a mano/);
  });
});
