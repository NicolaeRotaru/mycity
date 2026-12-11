import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { DbFinto } from './_supabase-finto';
import { NEGOZIO, preparaDb, sitoBuono } from './_sito-dal-pulsante-finto';
import { MOTIVI } from '@/lib/agenzia/sito-dal-pulsante-pagina';

/**
 * IL SITO COL CODICE DELLA CORSA NON VA ONLINE — settimo collaudo (A-m1), prova del collaudatore 6-A portata nel repo.
 *
 * Dal sesto giro ogni pressione porta all'AD il codice della sua corsa (`dati.lavoro_id`), perché il flusso 90 non la
 * serva dalla sua memoria. Il compito dice all'AD di non scriverlo nel sito; se lo scrive lo stesso, il sito andava
 * online col codice dentro, senza anteprima. Adesso un sito che contiene il codice si scarta: la corsa si chiude senza
 * sito, col motivo del codice interno (ottavo collaudo, B m-3), e la pressione torna al negozio. Rossa su bf56f3f.
 */
const stato = vi.hoisted(() => ({
  db: null as unknown as DbFinto,
  utente: '',
  archiviata: false as boolean | null,
  risposta: null as null | { data: unknown; error: unknown },
  usati: 0,
  oggi: 0,
  oggiNegozio: 0 as number | undefined,
  chiamate: [] as { nome: string; a: Record<string, unknown> }[],
  corpi: [] as Record<string, unknown>[],
  lavori: {} as Record<string, unknown>,
  guasti: {} as Record<string, number>,
}));

// Il codice della corsa fisso e quasi senza cifre: un codice a caso con tante cifre di fila a volte cadeva già nel
// controllo dei telefoni e dei prezzi, e la prova diventava rossa o verde a seconda del caso.
const CODICE = 'abcdefab-cdef-4abc-afed-abcdefabcdef';
vi.mock('node:crypto', async (orig) => ({ ...(await orig<typeof import('node:crypto')>()), randomUUID: () => CODICE }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/env', () => ({ env: { appUrl: () => 'https://www.mycity-marketplace.com' } }));
vi.mock('@/lib/agenti/n8n', async () => {
  const vero = await vi.importActual<typeof import('@/lib/agenti/n8n')>('@/lib/agenti/n8n');
  return {
    ...vero,
    adCollegato: () => true,
    avviaLavoro: vi.fn(async (lavoro: string, venditore: string, nome: string, prima: unknown, job: Parameters<typeof vero.avviaLavoro>[4]) => {
      stato.corpi.push(JSON.parse(JSON.stringify(vero.corpoLavoro(lavoro, venditore, nome, prima, job))));
      return { ok: true };
    }),
    leggiLavoro: vi.fn(async (lavoro: string) => stato.lavori[lavoro] ?? { stato: 'in_corso' }),
  };
});
vi.mock('@/lib/supabase/server', async () => {
  const { adminFinto } = await import('./_sito-dal-pulsante-finto');
  return { getAdminSupabase: () => adminFinto(stato), getCurrentUser: async () => null, getServerSupabase: async () => ({}) };
});

const { generaIlSito, statoPerIlNegozio, VENDITORE_DEL_PULSANTE } = await import('@/lib/agenzia/sito-dal-pulsante');

beforeEach(() => {
  stato.db = preparaDb();
  stato.utente = NEGOZIO;
  stato.archiviata = false;
  stato.risposta = null;
  stato.usati = 0;
  stato.oggi = 0;
  stato.oggiNegozio = 0;
  stato.chiamate = [];
  stato.corpi = [];
  stato.lavori = {};
  stato.guasti = {};
});

const riga = () => (stato.db.tabelle.siti_dal_pulsante as Record<string, unknown>[])[0];

describe('settimo collaudo (A-m1): il codice della corsa nel sito', () => {
  it.each([
    ['scritto così com’è', (l: string) => l],
    ['scritto in maiuscolo', (l: string) => l.toUpperCase()],
  ])('l’AD scrive il codice nel sito (%s): il sito NON va online, la corsa si chiude col motivo del codice interno', async (_c, come) => {
    expect((await generaIlSito(NEGOZIO)).esito).toBe('partito');
    const lavoro = String(stato.corpi[0].lavoro);
    expect(lavoro, 'controprova: il codice della corsa è quello fisso').toBe(CODICE);
    const conCodice = sitoBuono({ come_arrivare: `Siamo in Via Roma, in centro. Codice della richiesta: ${come(lavoro)}.` });
    stato.lavori[lavoro] = { stato: 'pronta', venditore: VENDITORE_DEL_PULSANTE, risultato: conCodice };
    const s = await statoPerIlNegozio(NEGOZIO);
    expect(JSON.stringify(riga().sito ?? null).toLowerCase(), 'il sito online contiene il codice della corsa').not.toContain(lavoro.toLowerCase());
    expect(riga().sito_stato).toBe('errore');
    expect(s?.online).toBe(false);
    // Ottavo collaudo (B m-3): il motivo è suo, non quello dei prezzi e dei telefoni.
    expect(s?.motivo).toBe(MOTIVI.codiceInterno);
    expect(stato.chiamate.some((c) => c.nome === 'sito_dal_pulsante_senza_sito'), 'la pressione torna al negozio (corsa chiusa senza sito)').toBe(true);
  });

  it('controprova: lo stesso sito senza il codice va online', async () => {
    expect((await generaIlSito(NEGOZIO)).esito).toBe('partito');
    const lavoro = String(stato.corpi[0].lavoro);
    stato.lavori[lavoro] = { stato: 'pronta', venditore: VENDITORE_DEL_PULSANTE, risultato: sitoBuono({ come_arrivare: 'Siamo in Via Roma, in centro.' }) };
    const s = await statoPerIlNegozio(NEGOZIO);
    expect(s?.online).toBe(true);
    expect(riga().sito_stato).toBe('pronto');
  });
});
