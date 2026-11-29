/**
 * R10-009 — La funzione che salva prodotto e varianti accetta le colonne che le arrivano davvero.
 *
 * `salva_prodotto_e_varianti` (405, 709) tiene una lista chiusa delle colonne del prodotto. Due
 * migrazioni arrivate dopo hanno aggiunto colonne senza toccarla:
 *  · 999k `tolto_dallo_staff_at`: la rotta dello staff (app/api/admin/products/route.ts, PATCH) la
 *    mette a null in ogni salvataggio con status 'available' e, con le varianti (il modulo le manda
 *    sempre), chiama la funzione → colonna_non_ammessa → «Impossibile aggiornare il prodotto»;
 *  · 999g `tipo`, `durata_minuti`, `dove_servizio` (COLONNE_DEL_SERVIZIO): un servizio con le
 *    varianti cadeva allo stesso modo.
 * La prova vera è sul database (tests/sql/rls/onda3-r10-salva-prodotto-colonne-nuove.test.sql). Qui
 * il freno leggero, senza Postgres: l'ULTIMA definizione della funzione, nell'ordine in cui le
 * migrazioni si applicano (LC_ALL=C), ha quelle colonne nelle sue liste. Le prove della rotta usano
 * un client finto che la lista non la conosce (tests/unit/aiuti/salva-varianti-finta.ts): senza
 * questo freno il buco non si vede.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { COLONNE_DEL_SERVIZIO } from '@/lib/products/servizio';

const CARTELLA = join(process.cwd(), 'migrations');

/** Il testo dell'ultima CREATE OR REPLACE di salva_prodotto_e_varianti, nell'ordine dei byte. */
function ultimaDefinizione(): { file: string; corpo: string } {
  const files = readdirSync(CARTELLA).filter((f) => f.endsWith('.sql')).sort();
  let trovata: { file: string; corpo: string } | null = null;
  for (const file of files) {
    const testo = readFileSync(join(CARTELLA, file), 'utf8');
    const re = /CREATE OR REPLACE FUNCTION public\.salva_prodotto_e_varianti\([\s\S]*?\n\$function\$;/g;
    for (const m of testo.matchAll(re)) trovata = { file, corpo: m[0] };
  }
  if (!trovata) throw new Error('nessuna definizione di salva_prodotto_e_varianti nelle migrazioni');
  return trovata;
}

/** Le colonne scritte fra apici in un ARRAY[...] che segue `marca`. */
function colonneDopo(corpo: string, marca: RegExp): string[] {
  const m = corpo.match(marca);
  if (!m || m.index === undefined) return [];
  const da = corpo.indexOf('ARRAY[', m.index);
  const a = corpo.indexOf(']', da);
  return [...corpo.slice(da, a).matchAll(/'([a-z_]+)'/g)].map((x) => x[1]);
}

describe('R10-009 · salva_prodotto_e_varianti conosce le colonne nuove dei prodotti', () => {
  const { file, corpo } = ultimaDefinizione();
  const perTutti = colonneDopo(corpo, /v_ammesse\s+text\[\]\s+:=/);
  const soloServizio = colonneDopo(corpo, /v_ammesse\s+:=\s+v_ammesse\s+\|\|/);

  it('controprova: le liste si leggono (nome, prezzo, proprietario)', () => {
    expect(perTutti, file).toEqual(expect.arrayContaining(['name', 'price', 'status']));
    expect(soloServizio, file).toContain('seller_id');
  });

  it('le colonne del servizio (999g) sono nella lista di tutti', () => {
    for (const colonna of COLONNE_DEL_SERVIZIO) expect(perTutti, `${file}: ${colonna}`).toContain(colonna);
  });

  it('il segno dello staff (999k) è solo nella lista della chiave di servizio', () => {
    expect(soloServizio, file).toContain('tolto_dallo_staff_at');
    expect(perTutti, file).not.toContain('tolto_dallo_staff_at');
  });
});
