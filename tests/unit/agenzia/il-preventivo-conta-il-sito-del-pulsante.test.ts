import { describe, it, expect, vi, beforeEach } from 'vitest';
import { nuovoDb, supabaseFinto, type DbFinto } from './_supabase-finto';

/**
 * IL PREVENTIVO CONTA IL SITO DEL PULSANTE — sesto collaudo (M1, 10/12/2026).
 *
 * Il sito del pulsante «Genera il mio sito» online (migrazione 999zt, `siti_dal_pulsante` con `sito`) è un sito: il
 * preventivo letto dal database (lib/agenzia/leggi-preventivo.ts → `cosaManca`, lib/agenzia/preventivo.ts) non dice
 * più «La tua attività non ha ancora un sito web suo», in nessuna pagina che lo usa (la pagina «Sito web», il
 * preventivo del negozio, il link col codice). Conta solo per «cosa manca»: l'offerta su misura resta quella di prima.
 * Una corsa ancora in corso (nessun sito online), la tabella che non c'è o una lettura caduta valgono «nessun sito».
 */

const db = vi.hoisted(() => ({ attuale: null as unknown as DbFinto }));
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => supabaseFinto(db.attuale) }));
vi.mock('@/lib/logger', () => ({ logger: { error: () => undefined, warn: () => undefined, info: () => undefined } }));

const { leggiPreventivo } = await import('@/lib/agenzia/leggi-preventivo');

const ID = '0de1905e-7000-4000-8000-0000000000bb';
const SITO = { origine: 'ad', fascia: 'business', sottotitolo: 'Il forno', pagine: [{ titolo: 'Home', percorso: '/', sezioni: [] }], daConfermare: [], fonti: [], note: [], pubblicata: false };
const NON_HA_SITO = 'La tua attività non ha ancora un sito web suo.';

beforeEach(() => {
  db.attuale = nuovoDb();
  db.attuale.tabelle.profiles = [{ id: ID, role: 'seller', store_name: 'Forno di Prova', business_type: 'forno', store_customization: { socials: { instagram: 'forno' } }, store_media: [] }];
  db.attuale.tabelle.products = [];
  db.attuale.tabelle.site_settings = [];
  db.attuale.tabelle.abbonamenti_servizi = [];
  db.attuale.tabelle.schede_clienti = [];
  db.attuale.tabelle.analisi_negozi = [];
  db.attuale.tabelle.siti_dal_pulsante = [];
});

const conIlSito = (sito: unknown, stato: string) => {
  db.attuale.tabelle.siti_dal_pulsante = [{ seller_id: ID, nome_attivita: 'Forno di Prova', fascia: 'business', sito, sito_stato: stato }];
};

describe('M1 — il sito del pulsante online è un sito, per il preventivo', () => {
  it('controprova: senza sito del pulsante il preventivo dice che il sito manca', async () => {
    const { preventivo } = await leggiPreventivo(ID);
    expect(preventivo.righe.find((r) => r.id === 'sito_web')?.perche).toEqual([NON_HA_SITO]);
    expect(preventivo.giaAPosto).not.toContain('sito_web');
  });

  it('col sito del pulsante online il sito non manca più: è fra le cose a posto', async () => {
    conIlSito(SITO, 'pronto');
    const { preventivo } = await leggiPreventivo(ID);
    expect(preventivo.righe.find((r) => r.id === 'sito_web')).toBeUndefined();
    expect(preventivo.giaAPosto).toContain('sito_web');
    expect(JSON.stringify(preventivo)).not.toContain(NON_HA_SITO);
  });

  it('anche mentre l’AD ne scrive uno nuovo (in corso, col sito di prima online), e anche nel link pubblico', async () => {
    conIlSito(SITO, 'in_corso');
    const { preventivo } = await leggiPreventivo(ID, undefined, { pubblico: true });
    expect(preventivo.righe.find((r) => r.id === 'sito_web')).toBeUndefined();
  });

  it('la prima corsa ancora in corso (nessun sito online) non è un sito', async () => {
    conIlSito(null, 'in_corso');
    const { preventivo } = await leggiPreventivo(ID);
    expect(preventivo.righe.find((r) => r.id === 'sito_web')?.perche).toEqual([NON_HA_SITO]);
  });

  it('la tabella che non c’è ancora (999zt non applicata) vale «nessun sito», e il preventivo si legge lo stesso', async () => {
    db.attuale.tabelleMancanti = ['siti_dal_pulsante'];
    const { preventivo } = await leggiPreventivo(ID);
    expect(preventivo.righe.find((r) => r.id === 'sito_web')?.perche).toEqual([NON_HA_SITO]);
  });

  it('l’offerta su misura non cambia: il sito del pulsante non è un sito da collegare né da rifare', async () => {
    const senza = (await leggiPreventivo(ID)).preventivo.offerta;
    expect(senza?.proposte?.length, 'controprova: l’offerta c’è').toBeGreaterThan(0);
    conIlSito(SITO, 'pronto');
    const con = (await leggiPreventivo(ID)).preventivo.offerta;
    expect(con).toEqual(senza);
  });
});
