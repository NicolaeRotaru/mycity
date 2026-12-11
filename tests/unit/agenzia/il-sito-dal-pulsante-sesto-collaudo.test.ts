import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { DbFinto } from './_supabase-finto';
import { NEGOZIO, preparaDb } from './_sito-dal-pulsante-finto';

/**
 * IL SITO DAL PULSANTE — SESTO COLLAUDO, LATO SERVER (10/12/2026).
 *
 * Le prove dei collaudatori 5-A e 5-B portate nel repo (archiviata-senza-funzione, uccidi-i-sopravvissuti), più
 * quelle delle cure di questo giro. Ognuna è rossa senza la sua cura:
 *  · B-m3: la funzione dell'archivio che non c'è (PGRST202) vale «non archiviata», come per le altre porte del sito;
 *  · S5: il decimo sito del giorno di tutti ferma il pulsante (con `<=` restava acceso);
 *  · P6: un testo tecnico in `sito_errore` non arriva mai al negozio;
 *  · B-m5: i dati del negozio che non si leggono, un lavoro oltre i 60 KB e il collegamento con l'AD non acceso sono
 *    guasti nostri: la corsa si rimette col motivo vero, che non invita a riprovare, e finiscono nel log degli errori;
 *  · A-m5: leggere i dati del negozio sta DENTRO il `try` che rimette la corsa: fuori, un guasto lasciava la corsa
 *    «in corso» per 45 minuti col posto del giorno occupato.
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
  guasti: {} as Record<string, number>,
  /** La funzione `attivita_archiviata` che non c'è (la 999zi non applicata). */
  senzaFunzione: false,
  adCollegato: true,
  /** Se c'è, i dati pubblici del negozio sono questi; `null`: non si leggono. */
  vetrina: undefined as undefined | null | Record<string, unknown>,
  avviati: 0,
}));

const logger = vi.hoisted(() => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logger }));
vi.mock('@/lib/env', () => ({ env: { appUrl: () => 'https://www.mycity-marketplace.com' } }));
vi.mock('@/lib/agenti/n8n', () => ({
  adCollegato: () => stato.adCollegato,
  avviaLavoro: vi.fn(async () => { stato.avviati += 1; return { ok: true }; }),
  leggiLavoro: vi.fn(async () => ({ stato: 'in_corso' })),
}));
vi.mock('@/lib/agenzia/bozze-in-attesa', async () => {
  const vero = await vi.importActual<typeof import('@/lib/agenzia/bozze-in-attesa')>('@/lib/agenzia/bozze-in-attesa');
  return { ...vero, datiPubbliciDiUnNegozio: vi.fn(async (id: string) => (stato.vetrina === undefined ? vero.datiPubbliciDiUnNegozio(id) : stato.vetrina)) };
});
vi.mock('@/lib/supabase/server', async () => {
  const { adminFinto } = await import('./_sito-dal-pulsante-finto');
  return {
    getAdminSupabase: () => {
      const a = adminFinto(stato);
      const rpc = a.rpc;
      return {
        ...a,
        rpc: async (nome: string, arg: Record<string, unknown>) => (nome === 'attivita_archiviata' && stato.senzaFunzione
          ? { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.attivita_archiviata(p_id) in the schema cache' } }
          : rpc(nome, arg)),
      };
    },
    getCurrentUser: async () => null,
    getServerSupabase: async () => ({}),
  };
});

const { statoPerIlNegozio, generaIlSito } = await import('@/lib/agenzia/sito-dal-pulsante');
const { motivoPerIlNegozio, MOTIVI, NON_CONTATO, pulsanteFermo, fraseDelConto, testoDelPulsante, OGGI_FINITO, FRASI, finoAMezzanottePiacenza, ogniQuantoRileggere, MARGINE_DOPO_MEZZANOTTE_MS } = await import('@/lib/agenzia/sito-dal-pulsante-pagina');
const { datiPubbliciDiUnNegozio: datiVeri } = await vi.importActual<typeof import('@/lib/agenzia/bozze-in-attesa')>('@/lib/agenzia/bozze-in-attesa');

const riga = () => (stato.db.tabelle.siti_dal_pulsante as Record<string, unknown>[]).find((r) => r.seller_id === NEGOZIO);
const chiamate = (nome: string) => stato.chiamate.filter((c) => c.nome === nome);

beforeEach(() => {
  stato.db = preparaDb();
  stato.utente = NEGOZIO;
  stato.archiviata = false;
  stato.risposta = null;
  stato.usati = 0; stato.oggi = 0; stato.oggiNegozio = 0; stato.chiamate = []; stato.guasti = {};
  stato.senzaFunzione = false;
  stato.adCollegato = true;
  stato.vetrina = undefined;
  stato.avviati = 0;
  logger.error.mockClear();
});

describe('B-m3 — la funzione dell’archivio che non c’è (collaudatore 5-B)', () => {
  it('controprova: con la funzione che risponde «no», lo stato si legge', async () => {
    expect((await statoPerIlNegozio(NEGOZIO))?.puoGenerare).toBe(true);
  });

  it('PGRST202 su attivita_archiviata: la pagina legge lo stato e il negozio può premere, come per le altre porte del sito', async () => {
    stato.senzaFunzione = true;
    const s = await statoPerIlNegozio(NEGOZIO);
    expect(s, 'la rotta risponderebbe 503 «non riesco a leggere» a ogni lettura').not.toBeNull();
    expect(s?.puoGenerare).toBe(true);
    expect((await generaIlSito(NEGOZIO)).esito).toBe('partito');
  });

  it('un altro errore della domanda «è archiviata?» resta «non adesso»: non si fa partire un sito che non si doveva', async () => {
    stato.archiviata = null;
    expect((await generaIlSito(NEGOZIO)).esito).toBe('guasto');
    expect(chiamate('chiedi_sito_dal_pulsante')).toHaveLength(0);
  });
});

describe('i sopravvissuti del collaudatore 5-B', () => {
  it('S5 — il decimo sito del giorno di tutti: il riquadro dice «finiti» e il pulsante è fermo; al nono c’è ancora posto', async () => {
    stato.oggi = 10;
    const s = await statoPerIlNegozio(NEGOZIO);
    expect(s?.conto?.oggiCePosto).toBe(false);
    expect(pulsanteFermo(s!.conto)).toBe(true);
    expect(fraseDelConto(s!)).toBe(OGGI_FINITO);
    stato.oggi = 9;
    expect((await statoPerIlNegozio(NEGOZIO))?.conto?.oggiCePosto).toBe(true);
  });

  it('P6 — un testo tecnico in `sito_errore` non arriva mai al negozio', () => {
    for (const tecnico of ['n8n ha risposto 503 senza conferma', 'manca N8N_SCHEDA_SEGRETO', 'Il sito non è partito.', 'Il sito nuovo non è arrivato.']) {
      expect(Object.values(MOTIVI)).toContain(motivoPerIlNegozio(tecnico));
    }
  });
});

describe('B-m5 — i guasti nostri si dicono per quello che sono, e non invitano a riprovare', () => {
  // Con i dati veri il lavoro non arriva ai 60 KB: ogni campo è tagliato, e l'ultima versione tiene solo 400 caratteri
  // di descrizione. Per arrivarci qui la descrizione è fuori misura (una lista di testi invece di un testo): anche
  // tagliata a 400 voci supera il tetto, ed è la strada di `lavoroPerLAd` che lancia «non sta nei 60 KB».
  const lavoroGrande = async () => {
    const vera = (await datiVeri(NEGOZIO))!;
    return { ...vera, dati: { ...vera.dati, descrizione: Array.from({ length: 1000 }, () => 'a'.repeat(200)) } };
  };

  it.each([
    ['i dati del negozio che non si leggono', async () => { stato.vetrina = null; }, 'non si leggono'],
    ['il lavoro che non sta nei 60 KB del flusso 14', async () => { stato.vetrina = await lavoroGrande(); }, '60 KB'],
    ['il collegamento con l’AD non acceso (manca la chiave di n8n)', async () => { stato.adCollegato = false; }, 'N8N_SCHEDA_SEGRETO'],
  ])('%s: la corsa si rimette col motivo «guasto nostro», non conta, e lo scriviamo nel log degli errori', async (_caso, prepara, nelLog) => {
    await prepara();
    const r = await generaIlSito(NEGOZIO);
    expect(r).toEqual({ esito: 'non_partito', messaggio: MOTIVI.nostro });
    expect(stato.avviati, 'a n8n non parte niente').toBe(0);
    const rimessa = chiamate('sito_dal_pulsante_non_partito');
    expect(rimessa).toHaveLength(1);
    expect(rimessa[0].a.p_motivo).toBe(MOTIVI.nostro);
    expect(riga()).toMatchObject({ sito_stato: 'da_collegare', lavoro_sito: null, sito_errore: MOTIVI.nostro });
    expect(stato.usati).toBe(0);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(logger.error.mock.calls[0])).toContain(nelLog);

    const s = await statoPerIlNegozio(NEGOZIO);
    expect(s?.motivo).toBe(MOTIVI.nostro);
    expect(s?.motivo).toContain(NON_CONTATO);
    expect(s?.motivo).not.toMatch(/non risponde|riprova/i);
    // Il pulsante non dice «Riprova»: riprovare non risolve un guasto nostro.
    expect(s && testoDelPulsante(s)).toBe('Genera il mio sito');
  });

  it('n8n che dice di no resta «il servizio non risponde», col suo «Riprova»', async () => {
    const n8n = await import('@/lib/agenti/n8n');
    vi.mocked(n8n.avviaLavoro).mockResolvedValueOnce({ ok: false, errore: 'n8n ha risposto 503' });
    expect(await generaIlSito(NEGOZIO)).toEqual({ esito: 'non_partito', messaggio: MOTIVI.nonPartito });
    const s = await statoPerIlNegozio(NEGOZIO);
    expect(s && testoDelPulsante(s)).toBe('Riprova');
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('la frase è nostra: il riquadro la mostra così come arriva dal pulsante', async () => {
    const { avvisoDelPulsante } = await import('@/lib/agenzia/sito-dal-pulsante-pagina');
    expect(avvisoDelPulsante(503, MOTIVI.nostro)).toBe(MOTIVI.nostro);
    expect(MOTIVI.nostro).not.toBe(FRASI.guasto);
  });
});

describe('B-m4 — la mezzanotte di Piacenza, anche nelle notti del cambio d’ora', () => {
  it.each([
    ['le 23:59 del 10 dicembre (ora solare)', '2026-12-10T22:59:00Z', 60_000],
    ['mezzanotte in punto: la prossima è fra 24 ore', '2026-12-10T23:00:00Z', 86_400_000],
    ['le 00:30 del 28 marzo 2027: alle 2 l’ora salta avanti, la notte dura 23 ore', '2027-03-27T23:30:00Z', 81_000_000],
    ['le 00:30 del 25 ottobre 2026: alle 3 l’ora torna indietro, la notte dura 25 ore', '2026-10-24T22:30:00Z', 88_200_000],
  ])('%s', (_caso, adesso, attesa) => {
    expect(finoAMezzanottePiacenza(Date.parse(adesso))).toBe(attesa);
  });

  it('col pulsante fermo (i 3 di oggi, i siti di tutti, il mese) la pagina rilegge dopo mezzanotte; senza, no', () => {
    const adesso = Date.parse('2026-12-10T22:00:00Z');
    const conto = { usati: 1, tetto: 10, rimasti: 9, oggiCePosto: true, provatiOggi: 1, tettoOggi: 3 };
    const dopoMezzanotte = 3_600_000 + MARGINE_DOPO_MEZZANOTTE_MS;
    expect(ogniQuantoRileggere({ stato: { stato: 'nessuno', conto: { ...conto, provatiOggi: 3 } } }, adesso)).toBe(dopoMezzanotte);
    expect(ogniQuantoRileggere({ stato: { stato: 'errore', conto: { ...conto, oggiCePosto: false } } }, adesso)).toBe(dopoMezzanotte);
    expect(ogniQuantoRileggere({ stato: { stato: 'pronto', conto: { ...conto, usati: 10, rimasti: 0 } } }, adesso)).toBe(dopoMezzanotte);
    expect(ogniQuantoRileggere({ stato: { stato: 'pronto', conto } }, adesso)).toBe(false);
    expect(ogniQuantoRileggere({ stato: { stato: 'nessuno', conto: null } }, adesso)).toBe(false);
    // Mentre l'AD scrive vale il ricontrollo dei 21 secondi, anche col pulsante fermo.
    expect(ogniQuantoRileggere({ stato: { stato: 'in_corso', conto: { ...conto, provatiOggi: 3 } } }, adesso)).toBe(21_000);
  });
});
