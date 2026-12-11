import { beforeEach, describe, expect, it, vi } from 'vitest';
import { nuovoDb, supabaseFinto, type DbFinto } from './agenzia/_supabase-finto';

/**
 * Il «su misura» di una scheda già salvata, prima di arrivare all'ordine di SDG e all'AD, passa dal filtro delle
 * promesse della fascia: quello che il listino non dà non parte.
 */
const LAVORO = '11111111-2222-4333-8444-555555555555';
const ID = '0de1905e-7000-4000-8000-0000000000e1';

const stato = vi.hoisted(() => ({
  db: null as unknown as DbFinto,
  avviati: [] as { lavoro: string; job: { dati: Record<string, unknown> } }[],
  lavori: {} as Record<string, unknown>,
}));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/stripe/webhook/comune', () => ({ notifyAdmins: vi.fn(async () => undefined) }));
vi.mock('@/lib/agenti/n8n', () => ({
  adCollegato: () => true,
  avviaLavoro: vi.fn(async (lavoro: string, _v: string, _n: string, _p: unknown, job: { dati: Record<string, unknown> }) => {
    stato.avviati.push({ lavoro, job });
    return { ok: true };
  }),
  leggiLavoro: vi.fn(async (lavoro: string) => stato.lavori[lavoro] ?? { stato: 'sconosciuto', errore: 'n8n non risponde' }),
}));
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => supabaseFinto(stato.db) }));

const { chiediIlPianoCompleto } = await import('@/lib/agenzia/ordine-sdg');

const ordine = () => stato.db.tabelle.ordini_sdg[0];

beforeEach(() => {
  stato.db = nuovoDb();
  stato.avviati = [];
  stato.db.tabelle.ordini_sdg = [{
    id: ID, seller_id: '0de1905e-7000-4000-8000-0000000000aa', nome_attivita: 'Caffè di Prova', fascia: 'business', lavoro: LAVORO,
    dati_attivita: { tipo: 'bar', dettaglio: null, indirizzo: null, citta: 'Piacenza', dallaScheda: null },
    piano: { periodo: { dal: '2026-12-07', al: '2027-01-03', titolo: 'x' }, intestazione: { hashtag: '#Piacenza' }, contenuti: [] },
    piano_completo_stato: 'da_collegare', lavoro_piano: null, aggiornato_il: '2026-12-01T10:00:00.000Z',
  }];
  stato.lavori = {
    [LAVORO]: {
      stato: 'in_corso',
      prima: {
        nome: 'Caffè di Prova',
        su_misura: {
          business: {
            perche: 'Un bar di quartiere che merita più clienti la mattina.',
            servizi: {
              social: 'Pubblichiamo 3 post e 2 video a settimana.',
              sito_web: 'Un sito di più pagine col menu della colazione.',
              analisi: 'Ogni mese i bar vicini a confronto.',
            },
          },
          premium: { perche: 'Il servizio completo.', servizi: { social: 'Le storie ogni giorno.' } },
        },
      },
    },
  };
});

describe('il su misura salvato passa dal filtro delle promesse prima dell ordine', () => {
  it('una promessa oltre il listino non entra nell ordine di SDG né nei dati per l AD', async () => {
    const esito = await chiediIlPianoCompleto(ID);
    expect(esito.esito).toBe('chiesto');
    const salvata = (ordine().dati_attivita as { dallaScheda: { perche: string | null; servizi: Record<string, string> } }).dallaScheda;
    expect(salvata.servizi.social).toBeUndefined(); // «3 post e 2 video a settimana» non è nel Business
    expect(salvata.servizi.sito_web).toBeTruthy();
    expect(salvata.servizi.analisi).toBeTruthy();
    expect(salvata.perche).toBeTruthy();
    const perLui = JSON.stringify(stato.avviati[0].job.dati);
    expect(perLui).not.toContain('3 post e 2 video a settimana');
    expect(perLui).toContain('Un sito di più pagine col menu della colazione.');
  });

  it('il perché fuori fascia non arriva a SDG', async () => {
    (stato.lavori[LAVORO] as { prima: { su_misura: { business: { perche: string } } } }).prima.su_misura.business.perche = 'Con noi 4 video a settimana e le storie ogni giorno.';
    await chiediIlPianoCompleto(ID);
    const salvata = (ordine().dati_attivita as { dallaScheda: { perche: string | null } }).dallaScheda;
    expect(salvata.perche).toBeNull();
  });
});
