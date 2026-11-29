import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname, relative, resolve } from 'node:path';

/**
 * Onda 3, R14-005 — Nessun giro di import fra i moduli del sito, e una prova che lo ferma.
 *
 * madge trovava cinque giri; quattro fra moduli veri: quando-arriva ↔ store-hours; i bonifici
 * (lib/stripe/payout.ts → rimborsi-da-dividere.ts → webhook/rimborsi-da-fuori.ts → payout.ts);
 * orfani-kyc ↔ potature-ritenzione; cart ↔ cart-sync. Il 28/11 cart ↔ cart-sync è già di soli tipi
 * e orfani-kyc ↔ potature-ritenzione non c'è più; ne sono nati tre nuovi, fuori dai file di R14
 * (elencati sotto, da chiudere). Reggevano per caso: i nomi che girano si usavano
 * solo dentro funzioni. Il giorno in cui qualcuno sposta una costante letta al caricamento (per esempio
 * PAUSA_RIMBORSO_DA_DIVIDERE) dentro il giro dei bonifici, il valore può arrivare `undefined` secondo
 * l'ordine di import, e un filtro dei bonifici con `undefined` non filtra più. Nessuna prova lo vedeva.
 *
 * Questa prova legge gli import di app/, lib/ e components/ (risolve `@/` e i percorsi relativi) e
 * cerca i giri fra import che girano davvero: `import type` ed `export type … from` non contano (li
 * cancella il compilatore). Il numero dei giri deve restare zero, tranne quelli scritti qui sotto
 * con il motivo, in file che questa riparazione non poteva toccare.
 */

const RADICE = resolve(__dirname, '..', '..');
const CARTELLE = ['app', 'lib', 'components'];
const ESTENSIONI = ['.ts', '.tsx'];

/**
 * Giri noti, fuori dai file di questa riparazione: ognuno col file e la modifica che lo chiude
 * (referto di R14, `serve_file_altrui`). Si tolgono da qui quando vengono chiusi.
 */
const GIRI_NOTI: ReadonlyArray<{ giro: string[]; perche: string }> = [
  // 28/11/2026 (CUC-R14-005): chiusi tutti e tre (analytics/ga.ts, agenzia/senza-prezzo.ts,
  // posta-non-partita.ts che prende comune.ts quando serve). L'elenco resta vuoto.
];

function fileDelSito(cartella: string, fuori: string[] = []): string[] {
  const dir = join(RADICE, cartella);
  if (!existsSync(dir)) return fuori;
  for (const nome of readdirSync(dir)) {
    if (nome === 'node_modules' || nome.startsWith('.')) continue;
    const pieno = join(dir, nome);
    const rel = relative(RADICE, pieno);
    if (statSync(pieno).isDirectory()) fileDelSito(rel, fuori);
    else if (ESTENSIONI.some((e) => nome.endsWith(e)) && !nome.endsWith('.d.ts')) fuori.push(rel);
  }
  return fuori;
}

function risolvi(da: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith('@/')) base = spec.slice(2);
  else if (spec.startsWith('.')) base = relative(RADICE, resolve(RADICE, dirname(da), spec));
  else return null;
  for (const c of [base, ...ESTENSIONI.map((e) => base + e), ...ESTENSIONI.map((e) => join(base, 'index' + e))]) {
    const pieno = join(RADICE, c);
    if (existsSync(pieno) && statSync(pieno).isFile()) return c.split('\\').join('/');
  }
  return null;
}

/** Gli import che girano davvero (non `import type`, non `export type … from`). */
function importVeri(file: string): string[] {
  const testo = readFileSync(join(RADICE, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const fuori: string[] = [];
  const re = /(?:^|\n)\s*(import|export)\s+(type\s+)?([^'";]*?)\s*from\s*['"]([^'"]+)['"]|(?:^|\n)\s*import\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(testo))) {
    if (m[6]) continue; // import dinamico: si carica quando serve, non chiude un giro al caricamento
    const spec = m[4] ?? m[5];
    if (!spec) continue;
    if (m[2]) continue; // `import type …` / `export type … from`
    // `import { type A, type B } from` — solo tipi anche se scritti dentro le graffe
    const nomi = (m[3] ?? '').trim();
    if (/^\{[\s\S]*\}$/.test(nomi)) {
      const voci = nomi.slice(1, -1).split(',').map((v) => v.trim()).filter(Boolean);
      if (voci.length > 0 && voci.every((v) => v.startsWith('type '))) continue;
    }
    const r = risolvi(file, spec);
    if (r) fuori.push(r);
  }
  return fuori;
}

/** I giri (componenti fortemente connesse con più di un file, o un file che importa se stesso). */
function giri(): string[][] {
  const files = CARTELLE.flatMap((c) => fileDelSito(c));
  return giriDi(new Map(files.map((f) => [f, importVeri(f)])));
}

function giriDi(archi: Map<string, string[]>): string[][] {
  const files = [...archi.keys()];
  let indice = 0;
  const idx = new Map<string, number>();
  const basso = new Map<string, number>();
  const pila: string[] = [];
  const inPila = new Set<string>();
  const trovati: string[][] = [];
  const visita = (v: string) => {
    idx.set(v, indice);
    basso.set(v, indice);
    indice++;
    pila.push(v);
    inPila.add(v);
    for (const w of archi.get(v) ?? []) {
      if (!archi.has(w)) continue;
      if (!idx.has(w)) {
        visita(w);
        basso.set(v, Math.min(basso.get(v)!, basso.get(w)!));
      } else if (inPila.has(w)) {
        basso.set(v, Math.min(basso.get(v)!, idx.get(w)!));
      }
    }
    if (basso.get(v) === idx.get(v)) {
      const comp: string[] = [];
      let w: string;
      do {
        w = pila.pop()!;
        inPila.delete(w);
        comp.push(w);
      } while (w !== v);
      if (comp.length > 1 || (archi.get(v) ?? []).includes(v)) trovati.push(comp.sort());
    }
  };
  for (const f of files) if (!idx.has(f)) visita(f);
  return trovati;
}

const eNoto = (giro: string[]) => GIRI_NOTI.some((n) => n.giro.length === giro.length && n.giro.every((f) => giro.includes(f)));

describe('onda 3 · R14-005 — nessun giro di import fra i moduli del sito', () => {
  const trovati = giri();

  it('nessun giro nuovo: ogni giro di import che gira al caricamento è un errore', () => {
    expect(trovati.filter((g) => !eNoto(g)), 'un giro di import: una costante letta al caricamento può arrivare undefined').toEqual([]);
  });

  it('i giri chiusi da R14 restano chiusi (orari e fasce, bonifici e rimborsi da dividere, carrello)', () => {
    const tocca = (f: string) => trovati.some((g) => g.includes(f));
    for (const f of ['lib/quando-arriva.ts', 'lib/store-hours.ts', 'lib/stripe/payout.ts', 'lib/stripe/rimborsi-da-dividere.ts', 'lib/stripe/webhook/rimborsi-da-fuori.ts', 'lib/cart.ts']) {
      expect(tocca(f), `${f} è di nuovo dentro un giro di import`).toBe(false);
    }
  });

  it('la prova misura davvero: legge centinaia di file e riconosce un giro quando c è', () => {
    expect(CARTELLE.flatMap((c) => fileDelSito(c)).length).toBeGreaterThan(300);
    // Con GIRI_NOTI vuoto, la ricerca deve comunque riconoscere un giro (anche lungo) quando c'è.
    expect(giriDi(new Map([['a.ts', ['b.ts']], ['b.ts', ['c.ts']], ['c.ts', ['a.ts']], ['d.ts', ['a.ts']]]))).toEqual([['a.ts', 'b.ts', 'c.ts']]);
    expect(importVeri('lib/stripe/webhook/posta-non-partita.ts'), 'l import dinamico non conta, ma la prova legge il file').not.toContain('lib/stripe/webhook/comune.ts');
    // Il giro noto (fuori da R14) c'è ancora: se sparisce, va tolto dall'elenco.
    for (const n of GIRI_NOTI) expect(trovati.some((g) => n.giro.every((f) => g.includes(f))), `giro noto chiuso: toglilo da GIRI_NOTI (${n.giro.join(' ↔ ')})`).toBe(true);
  });
});
