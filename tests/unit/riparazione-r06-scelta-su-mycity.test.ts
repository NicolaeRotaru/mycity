import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * «Manca la colonna della scelta su MyCity» (`su_mycity`, 999zm) si decide col controllo comune
 * (lib/db/migrazione-148.ts, `colonnaNonTrovata`): un PGRST204 conta solo se nomina `su_mycity`.
 * Casi (dato → atteso):
 *  · la scrittura cade con un PGRST204 su `visibile_senza_abbonamento` → non è «manca la 999zm»: la scelta non è scritta
 *    (anche col «sì» con abbonamento, che senza la 999zm non avrebbe niente da scrivere), il registro dice il guasto vero
 *    e nessun avviso parla della 999zm;
 *  · la stessa cosa sulla lettura → la colonna c'è (`colonna: true`), la lettura è caduta (`letta: false`), e non si
 *    ripiega sulla lettura senza `su_mycity`; il controllo «c'è la colonna» risponde sì;
 *  · un PGRST204 che nomina `su_mycity` → resta «manca la 999zm», come prima.
 */

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));

import { logger } from '@/lib/logger';
import { colonnaSuMyCityPresente, leggiSceltaMyCity, segnaSuMyCity } from '@/lib/agenzia/solo-mycity';
import { colonnaNonTrovata } from '@/lib/db/migrazione-148';

type Errore = { code: string; message: string };
const SU_ALTRA_COLONNA: Errore = { code: 'PGRST204', message: "Could not find the 'visibile_senza_abbonamento' column of 'profiles' in the schema cache" };
const SU_MYCITY_MANCA: Errore = { code: 'PGRST204', message: "Could not find the 'su_mycity' column of 'profiles' in the schema cache" };

/** Un client finto: ogni scrittura e ogni lettura su `profiles` torna con l'errore dato; le chiamate si contano. */
function finto(errore: Errore) {
  const chiamate: Array<{ op: 'update' | 'select'; cosa: unknown }> = [];
  const risposta = { data: null, error: errore };
  const client = {
    from() {
      return {
        update(valori: unknown) {
          chiamate.push({ op: 'update', cosa: valori });
          return { eq: async () => risposta };
        },
        select(colonne: string) {
          chiamate.push({ op: 'select', cosa: colonne });
          return {
            eq: () => ({ maybeSingle: async () => risposta }),
            limit: async () => risposta,
          };
        },
      };
    },
  };
  return { admin: client as unknown as SupabaseClient, chiamate };
}

const parlaDella999zm = () =>
  [...vi.mocked(logger.warn).mock.calls, ...vi.mocked(logger.error).mock.calls].some(([testo]) => /999zm/.test(String(testo)));

beforeEach(() => {
  vi.mocked(logger.warn).mockClear();
  vi.mocked(logger.error).mockClear();
});

describe('un PGRST204 su un\'altra colonna non vuol dire che manchi la colonna della scelta su MyCity', () => {
  it('scrittura: la scelta non risulta scritta e il registro dice il guasto vero', async () => {
    for (const [suMyCity, conAbbonamento] of [[true, true], [true, false], [false, false]] as const) {
      vi.mocked(logger.warn).mockClear();
      vi.mocked(logger.error).mockClear();
      const { admin, chiamate } = finto(SU_ALTRA_COLONNA);
      const scritta = await segnaSuMyCity(admin, 'attivita-1', suMyCity, { conAbbonamento });
      const caso = JSON.stringify({ suMyCity, conAbbonamento });
      expect(scritta, caso).toBe(false);
      // Nessun ripiego «senza su_mycity»: la colonna guasta è un'altra.
      expect(chiamate, caso).toHaveLength(1);
      expect(parlaDella999zm(), caso).toBe(false);
      expect(logger.error, caso).toHaveBeenCalledWith(
        '[solo-mycity] scelta su MyCity non scritta sul profilo',
        expect.objectContaining({ message: SU_ALTRA_COLONNA.message }),
      );
    }
  });

  it('lettura: la colonna c\'è, è la lettura che è caduta', async () => {
    const { admin, chiamate } = finto(SU_ALTRA_COLONNA);
    expect(await leggiSceltaMyCity(admin, 'attivita-1')).toEqual({ suMyCity: null, letta: false, colonna: true });
    expect(chiamate).toHaveLength(1);
    expect(await colonnaSuMyCityPresente(finto(SU_ALTRA_COLONNA).admin)).toBe(true);
  });

  it('un PGRST204 che nomina su_mycity resta «manca la 999zm»', async () => {
    const { admin } = finto(SU_MYCITY_MANCA);
    expect(await segnaSuMyCity(admin, 'attivita-1', false, { conAbbonamento: false })).toBe(false);
    expect(logger.warn).toHaveBeenCalledWith('[solo-mycity] «non su MyCity» non scritto: manca la migrazione 999zm', { idAttivita: 'attivita-1' });
    expect(await segnaSuMyCity(finto(SU_MYCITY_MANCA).admin, 'attivita-1', true, { conAbbonamento: true })).toBe(true);
    expect(await colonnaSuMyCityPresente(finto(SU_MYCITY_MANCA).admin)).toBe(false);
    expect((await leggiSceltaMyCity(finto(SU_MYCITY_MANCA).admin, 'attivita-1')).colonna).toBe(false);
  });
});

/**
 * Collaudo dell'11/12/2026: il 42703 (che la voce nomina accanto al PGRST204) passava ancora per «manca la 999zm» anche
 * quando nomina un'altra colonna. Con l'elenco delle colonne, un 42703 che nomina una colonna conta solo se è una di
 * quelle; se non ne nomina nessuna resta com'è (vale).
 */
const ALTRA_COLONNA_42703: Errore = { code: '42703', message: 'column profiles.visibile_senza_abbonamento does not exist' };
const ALTRA_COLONNA_42703_TRA_VIRGOLETTE: Errore = { code: '42703', message: 'column "visibile_senza_abbonamento" does not exist' };
const DAL_TRIGGER: Errore = { code: '42703', message: 'record "new" has no field "telefono_verificato"' };
const SU_MYCITY_42703: Errore = { code: '42703', message: 'column profiles.su_mycity does not exist' };
const SENZA_NOME_42703: Errore = { code: '42703', message: 'undefined column' };

describe('un 42703 su un\'altra colonna non vuol dire che manchi la colonna della scelta su MyCity', () => {
  it('lettura: la colonna c\'è, è la lettura che è caduta', async () => {
    for (const [caso, errore] of [
      ['42703 con tabella e colonna', ALTRA_COLONNA_42703],
      ['42703 con la colonna tra virgolette', ALTRA_COLONNA_42703_TRA_VIRGOLETTE],
    ] as const) {
      const { admin, chiamate } = finto(errore);
      expect(await leggiSceltaMyCity(admin, 'attivita-1'), caso).toEqual({ suMyCity: null, letta: false, colonna: true });
      expect(chiamate, caso).toHaveLength(1);
      expect(await colonnaSuMyCityPresente(finto(errore).admin), caso).toBe(true);
    }
  });

  it('scrittura caduta per un trigger su un\'altra colonna: niente «manca la 999zm», e il «sì» con abbonamento non risulta scritto', async () => {
    const { admin, chiamate } = finto(DAL_TRIGGER);
    expect(await segnaSuMyCity(admin, 'attivita-1', false, { conAbbonamento: false })).toBe(false);
    expect(chiamate).toHaveLength(1);
    expect(parlaDella999zm()).toBe(false);
    expect(logger.error).toHaveBeenCalledWith('[solo-mycity] scelta su MyCity non scritta sul profilo', expect.objectContaining({ message: DAL_TRIGGER.message }));
    expect(await segnaSuMyCity(finto(DAL_TRIGGER).admin, 'attivita-1', true, { conAbbonamento: true })).toBe(false);
  });

  it('un 42703 che nomina su_mycity, o che non nomina nessuna colonna, resta «manca la 999zm»', async () => {
    for (const errore of [SU_MYCITY_42703, SENZA_NOME_42703]) {
      vi.mocked(logger.warn).mockClear();
      expect(await segnaSuMyCity(finto(errore).admin, 'attivita-1', false, { conAbbonamento: false }), errore.message).toBe(false);
      expect(logger.warn).toHaveBeenCalledWith('[solo-mycity] «non su MyCity» non scritto: manca la migrazione 999zm', { idAttivita: 'attivita-1' });
      expect(await colonnaSuMyCityPresente(finto(errore).admin), errore.message).toBe(false);
    }
  });

  it('il controllo comune: con l\'elenco guarda la colonna nominata, senza elenco vale come prima', () => {
    expect(colonnaNonTrovata(ALTRA_COLONNA_42703, ['su_mycity'])).toBe(false);
    expect(colonnaNonTrovata(DAL_TRIGGER, ['su_mycity'])).toBe(false);
    expect(colonnaNonTrovata({ message: 'column "visibile_senza_abbonamento" does not exist' }, ['su_mycity'])).toBe(false);
    expect(colonnaNonTrovata({ code: '42703', message: 'column "recovered_at" of relation "abandoned_carts" does not exist' }, ['recovered_at'])).toBe(true);
    expect(colonnaNonTrovata(SU_MYCITY_42703, ['su_mycity'])).toBe(true);
    expect(colonnaNonTrovata(SENZA_NOME_42703, ['su_mycity'])).toBe(true);
    expect(colonnaNonTrovata(ALTRA_COLONNA_42703)).toBe(true);
  });
});
