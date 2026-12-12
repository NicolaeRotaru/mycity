import { describe, it, expect, vi } from 'vitest';

/**
 * R02-007 — I negozi «Solo MyCity» segnati PRIMA della migrazione nuova (`su_mycity` vuoto,
 * `visibile_senza_abbonamento` vero) entrano gratis dal link. Quella catena non aveva nessuna prova: ogni
 * anello ha qui il suo caso, che diventa rosso togliendo la riga:
 *  1. lib/agenzia/solo-mycity.ts   — `visibile_senza_abbonamento` vero con `su_mycity` vuoto vale «sì»;
 *  2. lib/agenzia/preventivo-col-codice.ts — il preventivo letto col codice porta `soloMyCity` e `suMyCity`;
 *  3. lib/agenzia/scelte-del-venditore.ts — senza `suMyCity`, `soloMyCity` vale «sì»;
 *  4. lib/agenzia/scelte-del-venditore.ts — con quel «sì» e nessuna fascia, il titolare non può aggiungere un abbonamento.
 */

type Riga = Record<string, unknown> | null;
const mondo = vi.hoisted(() => ({
  profilo: null as Record<string, unknown> | null,
  preventivo: null as Record<string, unknown> | null,
  senzaColonna: false,
}));

vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => admin(),
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/env', () => ({ env: { appUrl: () => 'https://www.mycity-marketplace.com' } }));

function admin() {
  return {
    from: (tabella: string) => {
      let colonne = '';
      const q: Record<string, unknown> = {};
      q.select = (c: string) => { colonne = c; return q; };
      q.eq = () => q;
      q.maybeSingle = async () => {
        if (tabella === 'profiles') {
          if (mondo.senzaColonna && colonne.includes('su_mycity')) {
            return { data: null, error: { code: '42703', message: 'column profiles.su_mycity does not exist' } };
          }
          return { data: mondo.profilo as Riga, error: null };
        }
        if (colonne.includes('servizi_scelti')) return { data: null, error: { code: '42703', message: 'column servizi_scelti does not exist' } };
        return { data: mondo.preventivo as Riga, error: null };
      };
      return q;
    },
  };
}

const { leggiSceltaMyCity } = await import('@/lib/agenzia/solo-mycity');
const { leggiPreventivoColCodice } = await import('@/lib/agenzia/preventivo-col-codice');
const { scelteDelVenditore, sceltaDelTitolareRifiutata, SOLO_MYCITY_DEL_VENDITORE } = await import('@/lib/agenzia/scelte-del-venditore');

const PROFILO_DI_PRIMA = { visibile_senza_abbonamento: true, su_mycity: null };
const preventivoAperto = {
  seller_id: 'negozio-1', stato: 'aperto', fascia_scelta: null, profiles: { store_name: 'Fiori di Ada' },
};

describe('R02-007 — il «Solo MyCity» segnato prima della migrazione nuova', () => {
  it('1. leggiSceltaMyCity: visibile_senza_abbonamento vero e su_mycity vuoto vale «sì»', async () => {
    mondo.senzaColonna = false;
    mondo.profilo = PROFILO_DI_PRIMA;
    expect(await leggiSceltaMyCity(admin() as never, 'negozio-1')).toEqual({ suMyCity: true, letta: true, colonna: true });
  });
  it('1. anche prima della migrazione (colonna su_mycity assente): vale «sì» e lo dice', async () => {
    mondo.senzaColonna = true;
    mondo.profilo = { visibile_senza_abbonamento: true };
    expect(await leggiSceltaMyCity(admin() as never, 'negozio-1')).toEqual({ suMyCity: true, letta: true, colonna: false });
  });
  it('1. nessun segno (né sì né no) resta «lo sceglie il titolare»; il «no» scritto vince sul vecchio segno', async () => {
    mondo.senzaColonna = false;
    mondo.profilo = { visibile_senza_abbonamento: false, su_mycity: null };
    expect((await leggiSceltaMyCity(admin() as never, 'n')).suMyCity).toBeNull();
    mondo.profilo = { visibile_senza_abbonamento: true, su_mycity: false };
    expect((await leggiSceltaMyCity(admin() as never, 'n')).suMyCity).toBe(false);
  });

  it('2. il preventivo letto col codice porta soloMyCity e suMyCity veri per quel negozio', async () => {
    mondo.senzaColonna = false;
    mondo.profilo = PROFILO_DI_PRIMA;
    mondo.preventivo = preventivoAperto;
    const p = await leggiPreventivoColCodice('a'.repeat(64));
    expect(p?.soloMyCity).toBe(true);
    expect(p?.suMyCity).toBe(true);
  });
  it('2. un negozio senza segno non è «Solo MyCity»', async () => {
    mondo.profilo = { visibile_senza_abbonamento: false, su_mycity: null };
    mondo.preventivo = preventivoAperto;
    const p = await leggiPreventivoColCodice('a'.repeat(64));
    expect(p?.soloMyCity).toBe(false);
    expect(p?.suMyCity).toBeNull();
  });

  it('3. scelteDelVenditore: senza suMyCity, soloMyCity vero vale «sì»; falso resta vuoto', () => {
    expect(scelteDelVenditore({ fasciaScelta: null, soloMyCity: true }).mycity).toBe(true);
    expect(scelteDelVenditore({ fasciaScelta: null, soloMyCity: false }).mycity).toBeNull();
    expect(scelteDelVenditore({ fasciaScelta: null }).mycity).toBeNull();
    // il campo nuovo, se c'è, comanda sul vecchio
    expect(scelteDelVenditore({ fasciaScelta: null, soloMyCity: true, suMyCity: false }).mycity).toBe(false);
  });

  it('4. dal profilo di prima al link: il titolare non può aggiungere un abbonamento, e può entrare senza', async () => {
    mondo.senzaColonna = false;
    mondo.profilo = PROFILO_DI_PRIMA;
    mondo.preventivo = preventivoAperto;
    const p = await leggiPreventivoColCodice('a'.repeat(64));
    const v = scelteDelVenditore(p!);
    expect(v.mycity).toBe(true);
    expect(sceltaDelTitolareRifiutata(v, { fascia: 'base' })).toBe(SOLO_MYCITY_DEL_VENDITORE);
    expect(sceltaDelTitolareRifiutata(v, { fascia: null })).toBeNull();
  });
});
