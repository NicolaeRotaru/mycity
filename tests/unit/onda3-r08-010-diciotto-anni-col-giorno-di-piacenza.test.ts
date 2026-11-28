import { describe, it, expect, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

/**
 * R08-010 (onda 3) — Nel giorno dei 18 anni, fra mezzanotte e l'una, il modulo del fattorino diceva
 * sì e il database rifiutava con «Il valore inserito non è valido.».
 *
 * La regola ha due copie: lib/maggiore-eta.ts conta col giorno di Piacenza, il vincolo
 * profiles_maggiore_eta contava con CURRENT_DATE (il fuso della sessione, UTC su Supabase).
 * La prova vera del vincolo è SQL (tests/sql/rls/onda3-r08-i-diciotto-anni-col-giorno-di-piacenza.test.sql);
 * qui: ① la violazione del vincolo ha una frase che dice cosa correggere; ② l'ultima definizione
 * del vincolo nelle migrazioni conta col giorno di Europe/Rome, non con CURRENT_DATE; ③ il modulo
 * conta col giorno di Piacenza anche quando in UTC è ancora il giorno prima.
 */
vi.mock('@/lib/analytics/events', () => ({ trackErrorShown: () => undefined }));

const { friendlyError, ETA_NON_SUFFICIENTE } = await import('@/lib/errors');
const { motivoEta } = await import('@/lib/maggiore-eta');

describe('R08-010 — i 18 anni col giorno di Piacenza', () => {
  it('la violazione di profiles_maggiore_eta dice cosa correggere, non «valore non valido»', () => {
    const errore = {
      code: '23514',
      message: 'new row for relation "profiles" violates check constraint "profiles_maggiore_eta"',
    };
    const frase = friendlyError(errore);
    expect(frase).toBe(ETA_NON_SUFFICIENTE);
    expect(frase).toMatch(/18 anni compiuti/);
    expect(frase).not.toBe('Il valore inserito non è valido.');
  });

  it('controprova: un altro 23514 resta quello generico', () => {
    expect(friendlyError({ code: '23514', message: 'violates check constraint "altro_vincolo"' })).toBe('Il valore inserito non è valido.');
  });

  it('l’ultima definizione del vincolo nelle migrazioni conta col giorno di Europe/Rome', () => {
    const cartella = path.resolve(__dirname, '../../migrations');
    const file = readdirSync(cartella).filter((f) => f.endsWith('.sql')).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    let ultima: { file: string; testo: string } | null = null;
    for (const f of file) {
      const sql = readFileSync(path.join(cartella, f), 'utf8');
      const re = /ADD\s+CONSTRAINT\s+profiles_maggiore_eta\s+CHECK\s*\(([\s\S]*?)\)\s*(?:NOT VALID)?\s*;/gi;
      for (let m = re.exec(sql); m; m = re.exec(sql)) ultima = { file: f, testo: m[1] };
    }
    expect(ultima, 'il vincolo deve esserci').toBeTruthy();
    expect(ultima!.testo, `${ultima!.file}: il giorno della sessione non è quello di Piacenza`).not.toMatch(/CURRENT_DATE/i);
    expect(ultima!.testo).toMatch(/now\(\)\s+AT\s+TIME\s+ZONE\s+'Europe\/Rome'/i);
  });

  it('alle 00:30 del compleanno (23:30 UTC del giorno prima) il modulo conta i 18 anni', () => {
    // Marco, nato il 6/11/2008: il 6/11/2026 alle 00:30 a Piacenza in UTC è ancora il 5.
    expect(motivoEta('2008-11-06', '2026-11-06')).toBe('ok');
    expect(motivoEta('2008-11-06', '2026-11-05')).toBe('minorenne');
  });
});
