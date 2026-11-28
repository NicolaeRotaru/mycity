import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Onda 3 · R06-010 — Nella campanella metà degli avvisi cominciava con una faccina e metà no.
 *
 * La regola è già scelta (migrazione 215 per le campanelle del database, R31-024 per quelle delle rotte
 * d'ordine, lib/order-status.ts per le icone: niente faccine). Restavano le faccine negli avvisi scritti
 * dai lavori a orario e dall'annullo («⚠️ Carrello scaduto…», «⚠️ Credito MyCity non restituito…»,
 * «⚠️ 3 alert operativi») e negli oggetti e nei titoli delle email («🛒 Nuovo ordine», «📦 Il tuo ordine
 * è pronto», «✅ Ordine consegnato», «💶 Rimborso emesso», «🎁 …», «Benvenuto … 🎉»), accanto a quelli
 * senza («Ordine annullato», «Hai dimenticato qualcosa nel carrello»).
 *
 * Qui si leggono i file: i titoli delle campanelle (`title:` e `titolo:`), il titolo di ogni avviso agli
 * amministratori (`notifyAdmins(`), gli oggetti delle email (`subject:`) e il loro titolo grande (`<h1>`).
 *
 * LIMITE DICHIARATO: l'email del rimborso dei contanti (`refundCashTemplate` e gemelle, lib/email/
 * templates.ts) tiene «💶»: il suo oggetto lo fissa una prova di un'altra squadra
 * (il-rimborso-dei-contanti-arriva-col-bonifico.test.ts:255 e :275). Va tolto insieme a quella prova.
 */

const FACCINA = /[\p{Extended_Pictographic}✀-➿️]/u;

const FILE_DEGLI_AVVISI = [
  'app/api/cron/expire-checkouts/route.ts',
  'app/api/cron/expire-stale-orders/route.ts',
  'app/api/cron/operational-alerts/route.ts',
  'app/api/cron/release-payouts/route.ts',
  'lib/ordini/annulla.ts',
  'lib/ordini/reclamo-dei-contanti.ts',
];

const leggi = (file: string) => readFileSync(join(process.cwd(), file), 'utf8');

function titoli(testo: string): string[] {
  const trovati: string[] = [];
  for (const m of testo.matchAll(/\b(?:title|titolo):\s*(['`])((?:\\.|(?!\1)[^\\\n])*)\1/g)) trovati.push(m[2]);
  for (const m of testo.matchAll(/notifyAdmins\(\s*(['`])((?:\\.|(?!\1)[^\\\n])*)\1/g)) trovati.push(m[2]);
  return trovati;
}

/** L'oggetto e il titolo grande delle email, tranne il rimborso dei contanti (vedi il limite in cima). */
function voceDelleEmail(testo: string): string[] {
  const trovati: string[] = [];
  for (const riga of testo.split('\n')) {
    const oggetto = /\bsubject:\s*(['`])(.*)\1/.exec(riga)?.[2];
    const grande = /<h1[^>]*>(.*?)<\/h1>/.exec(riga)?.[1];
    for (const v of [oggetto, grande]) if (v) trovati.push(v);
  }
  // Gli oggetti scritti fuori da `subject:` (le scelte fra due testi).
  for (const m of testo.matchAll(/\?\s*'([^'\n]*)'\s*\n\s*:\s*'([^'\n]*)'/g)) trovati.push(m[1], m[2]);
  return trovati.filter((v) => !/^💶 \$\{titolo\}$/.test(v));
}

describe('Onda 3 · R06-010 — gli avvisi dei lavori a orario e dell annullo sono senza faccine', () => {
  it.each(FILE_DEGLI_AVVISI)('%s', (file) => {
    const elenco = titoli(leggi(file));
    expect(elenco.length, `${file}: nessun titolo trovato, la prova guarderebbe il vuoto`).toBeGreaterThan(0);
    expect(elenco.filter((t) => FACCINA.test(t)), `${file}: titoli con la faccina`).toEqual([]);
  });
});

describe('Onda 3 · R06-010 — oggetti e titoli delle email senza faccine', () => {
  it('lib/email/templates.ts', () => {
    const elenco = voceDelleEmail(leggi('lib/email/templates.ts'));
    expect(elenco.length).toBeGreaterThan(10);
    for (const v of ['Nuovo ordine', 'Il tuo ordine è pronto', 'Ordine consegnato', 'Rimborso emesso', 'Hai ricevuto una gift card']) {
      expect(elenco.some((e) => e.startsWith(v)), `«${v}» non trovato: la prova non lo guarda`).toBe(true);
    }
    expect(elenco.filter((e) => FACCINA.test(e))).toEqual([]);
  });

  it('la regola riconosce le faccine che c erano', () => {
    for (const vecchio of ['⚠️ Merce non rimessa in vendita', '🛒 Nuovo ordine', 'Benvenuto su MyCity Piacenza 🎉', 'Gift card acquistata ✓']) {
      expect(FACCINA.test(vecchio), vecchio).toBe(true);
    }
  });
});
