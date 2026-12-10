import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { DbFinto } from './_supabase-finto';
import { NEGOZIO, PRIVATI, preparaDb, sitoBuono, type Riga } from './_sito-dal-pulsante-finto';

/**
 * IL SITO DAL PULSANTE DEL NEGOZIO — 09/12/2026 (Nicola, verso le 23:10; scelte firmate alle 23:15).
 *
 * «Se il venditore preme il pulsante genera sito web, l'informazione passa prima da n8n che attiva AD e poi AD genera
 * il sito e lo mette nella pagina "Sito web" del venditore.» Queste prove dicono, sul codice del sito:
 *  ① il pulsante manda all'AD un lavoro che passa dal nodo VERO «Controlla il lavoro» del flusso 14, col venditore di
 *     sistema del pulsante, la fascia giusta (gratis → 5 pagine, abbonato → 7) e solo i dati pubblici del negozio;
 *  ② il secondo clic trova la corsa del primo e non manda un secondo lavoro;
 *  ③ con n8n giù la corsa si rimette «da_collegare» col motivo, e il codice chiede al database di non contarla;
 *  ④ una risposta dell'AD con un prezzo o un telefono va in errore e il sito di prima resta online;
 *  ⑤ chi ha già il sito dall'ordine di SDG, o è sospeso, respinto, archiviato, non preme;
 *  ⑥ la rotta risponde con i messaggi in parole semplici, senza codici, passando dal middleware VERO (collaudo del
 *     10/12): il negozio in verifica non vede il riquadro e non preme, l'admin non preme.
 *
 * I TETTI (10 al mese gratis; con l'abbonamento nessun tetto del mese, Nicola il 10/12/2026 — prima erano 20 —; 3 al
 * giorno per negozio e 10 al giorno in tutto, abbonati compresi), i due clic davvero insieme e «il conto non scende»
 * li tiene il database, e si provano sul database vero: tests/sql/rls/il-sito-dal-pulsante-tiene-il-conto.test.sql e
 * il-sito-dal-pulsante-due-clic-insieme.test.sql. Qui la funzione del database è una finta che ne copia le risposte:
 * serve a provare cosa fa il CODICE con ogni risposta, non a provare i tetti.
 */

const SDG_ID = '11111111-1111-1111-1111-5d9000000001';

const stato = vi.hoisted(() => ({
  db: null as unknown as DbFinto,
  utente: '',
  archiviata: false as boolean | null,
  risposta: null as null | { data: unknown; error: unknown },
  usati: 0,
  oggi: 0,
  oggiNegozio: 0 as number | undefined,
  chiamate: [] as { nome: string; a: Record<string, unknown> }[],
  avviati: [] as { lavoro: string; venditore: string; nome: string; prima: Record<string, unknown>; job: Record<string, unknown> }[],
  esitoAvvio: { ok: true } as { ok: boolean; errore?: string },
  lavori: {} as Record<string, unknown>,
  guasti: {} as Record<string, number>,
  appUrlRotto: false,
}));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/env', () => ({
  env: {
    appUrl: () => {
      if (stato.appUrlRotto) throw new Error('appUrl rotto');
      return 'https://www.mycity-marketplace.com';
    },
  },
}));
vi.mock('@/lib/agenti/n8n', () => ({
  adCollegato: () => true,
  avviaLavoro: vi.fn(async (lavoro: string, venditore: string, nome: string, prima: Record<string, unknown>, job: Record<string, unknown>) => {
    stato.avviati.push({ lavoro, venditore, nome, prima, job });
    return stato.esitoAvvio;
  }),
  // Un valore, o una funzione: così una prova può cambiare la riga MENTRE l'esito arriva (una corsa chiusa da un altro).
  leggiLavoro: vi.fn(async (lavoro: string) => {
    const v = stato.lavori[lavoro];
    return (typeof v === 'function' ? (v as () => unknown)() : v) ?? { stato: 'in_corso' };
  }),
}));
// Il middleware è quello VERO (collaudo del 10/12): si fingono solo l'accesso (chi è entrato) e il freno.
vi.mock('@/lib/rate-limit', () => ({
  rateLimitAsync: vi.fn(async () => ({ allowed: true, remaining: 99, retryAfterSec: 0, limit: 100 })),
  getClientIp: () => '127.0.0.1',
}));
vi.mock('@/lib/supabase/server', async () => {
  const { adminFinto } = await import('./_sito-dal-pulsante-finto');
  return {
    getAdminSupabase: () => adminFinto(stato),
    getCurrentUser: async () => (stato.utente ? { id: stato.utente } : null),
    getServerSupabase: async () => ({}),
  };
});

const { generaIlSito, statoPerIlNegozio, aggiornaIlSitoDelPulsante, tempoPerIlPulsante, VENDITORE_DEL_PULSANTE, COMPITO_SITO_DAL_PULSANTE, MESSAGGI } = await import('@/lib/agenzia/sito-dal-pulsante');
const { sitoDallaRisposta } = await import('@/lib/agenzia/sito-dell-ordine-ad');
const { adminFinto } = await import('./_sito-dal-pulsante-finto');
const {
  fraseDelConto, fraseTettoMese, fraseTettoNegozio, testoDelPulsante, ogniQuantoRicontrollare, ogniQuantoRileggere, avvisoDelPulsante, pulsanteFermo,
  MOTIVI, NON_CONTATO, OGGI_FINITO, FRASI,
} = await import('@/lib/agenzia/sito-dal-pulsante-pagina');
const { VENDITORE_DEI_PIANI } = await import('@/lib/agenzia/piano-completo-ad');
const { STANDARD } = await import('@/lib/agenzia/sito-finito/standard');
const rotta = await import('@/app/api/seller/sito-generato/route');


beforeEach(() => {
  stato.db = preparaDb();
  stato.utente = NEGOZIO;
  stato.archiviata = false;
  stato.risposta = null;
  stato.usati = 0;
  stato.oggi = 0;
  stato.oggiNegozio = 0;
  stato.chiamate = [];
  stato.avviati = [];
  stato.esitoAvvio = { ok: true };
  stato.lavori = {};
  stato.guasti = {};
  stato.appUrlRotto = false;
});

const riga = () => (stato.db.tabelle.siti_dal_pulsante as Riga[]).find((r) => r.seller_id === NEGOZIO);
const chiamate = (nome: string) => stato.chiamate.filter((c) => c.nome === nome);


describe('① il pulsante manda all’AD il lavoro giusto', () => {
  it('versione gratis: venditore di sistema del pulsante, sito del Business (5 pagine), corsa presa nel database prima di partire', async () => {
    const r = await generaIlSito(NEGOZIO);
    expect(r.esito).toBe('partito');
    expect(stato.avviati).toHaveLength(1);
    const { lavoro, venditore, job } = stato.avviati[0];
    expect(venditore).toBe(VENDITORE_DEL_PULSANTE);
    expect(venditore).not.toBe(VENDITORE_DEI_PIANI);
    const presa = chiamate('chiedi_sito_dal_pulsante')[0].a;
    expect(presa).toMatchObject({ p_seller: NEGOZIO, p_abbonato: false, p_fascia: 'business', p_nome: 'Forno di Prova' });
    expect(presa.p_lavoro).toBe(lavoro);
    const dati = job.dati as { abbonamento: { fascia: string; standard: unknown[] }; locale: { nome: string; tipo: string; citta: string } };
    expect(dati.abbonamento.fascia).toBe('business');
    expect(dati.abbonamento.standard).toHaveLength(5);
    expect(dati.locale).toMatchObject({ nome: 'Forno di Prova', tipo: 'Forno e panetteria', citta: 'Piacenza' });
    expect(job.compito).toBe(COMPITO_SITO_DAL_PULSANTE);
    expect(r.esito === 'partito' && r.stato.stato).toBe('in_corso');
  });

  it('con l’abbonamento (anche col pagamento in ritardo): sito del Premium, 7 pagine; un abbonamento chiuso non conta', async () => {
    for (const [statoAbbonamento, fascia, pagine] of [['active', 'premium', 7], ['past_due', 'premium', 7], ['canceled', 'business', 5]] as const) {
      stato.db = preparaDb();
      stato.db.tabelle.abbonamenti_servizi = [{ seller_id: NEGOZIO, stato: statoAbbonamento, fascia: 'premium' }];
      stato.avviati = []; stato.chiamate = [];
      expect((await generaIlSito(NEGOZIO)).esito, statoAbbonamento).toBe('partito');
      const dati = stato.avviati[0].job.dati as { abbonamento: { fascia: string; standard: unknown[] } };
      expect(dati.abbonamento.fascia, statoAbbonamento).toBe(fascia);
      expect(dati.abbonamento.standard, statoAbbonamento).toHaveLength(pagine);
      expect(chiamate('chiedi_sito_dal_pulsante')[0].a.p_abbonato, statoAbbonamento).toBe(fascia === 'premium');
    }
    expect(STANDARD.business).toHaveLength(5);
    expect(STANDARD.premium).toHaveLength(7);
  });

  it('all’AD vanno solo i dati pubblici del negozio: niente dati del titolare, niente telefoni né email, niente prezzi', async () => {
    await generaIlSito(NEGOZIO);
    const { job, prima, nome } = stato.avviati[0];
    const tutto = JSON.stringify({ job, prima, nome });
    for (const privato of PRIVATI) expect(tutto, privato).not.toContain(privato);
    expect(tutto).not.toContain('3,50');
    const vetrina = (job.dati as { dalla_vetrina: { prodotti: string[]; descrizione: string } }).dalla_vetrina;
    expect(vetrina.prodotti).toEqual(['Pane di grano duro']);
    expect(vetrina.descrizione).toContain('Pane ogni mattina dal forno a legna');
    expect(vetrina.descrizione).toContain('[telefono]');
  });

  it('il lavoro passa dal nodo vero «Controlla il lavoro» del flusso 14 e sta nei suoi tetti, anche misurato in byte', async () => {
    await generaIlSito(NEGOZIO);
    const { lavoro, venditore, nome, prima, job } = stato.avviati[0];
    const corpo = JSON.parse(JSON.stringify({ lavoro, venditore, nome, prima, ...job }));
    const codice = fs.readFileSync(path.join(__dirname, 'materiale', 'controlla-lavoro-flusso-14.js'), 'utf8');
    const $ = (n: string) => ({ first: () => (n === 'Dal sito del venditore' ? { json: { body: corpo } } : undefined) });
    const Fn = Object.getPrototypeOf(async function () {}).constructor as new (...a: string[]) => (x: unknown) => Promise<{ json: Record<string, unknown> }[]>;
    const [esito] = await new Fn('$', codice)($);
    expect(esito.json.valido, String(esito.json.motivo)).toBe(true);
    expect(esito.json.venditore).toBe(VENDITORE_DEL_PULSANTE);
    expect(Buffer.byteLength(JSON.stringify({ compito: job.compito, dati: job.dati, schema: job.schema }), 'utf8')).toBeLessThanOrEqual(60_000);
  });
});

describe('② due clic', () => {
  it('il secondo trova la corsa del primo e non manda un secondo lavoro', async () => {
    expect((await generaIlSito(NEGOZIO)).esito).toBe('partito');
    const secondo = await generaIlSito(NEGOZIO);
    expect(secondo.esito).toBe('gia_in_corso');
    expect(stato.avviati).toHaveLength(1);
    expect(riga()?.lavoro_sito).toBe(stato.avviati[0].lavoro);
  });
});

describe('③ n8n giù', () => {
  it('la corsa torna «da_collegare» col motivo, il codice chiede di non contarla, e la pagina dice che il tentativo non è consumato', async () => {
    stato.esitoAvvio = { ok: false, errore: 'n8n non risponde' };
    const r = await generaIlSito(NEGOZIO);
    expect(r).toEqual({ esito: 'non_partito', messaggio: MESSAGGI.nonPartito });
    const presa = chiamate('chiedi_sito_dal_pulsante')[0].a;
    const rimessa = chiamate('sito_dal_pulsante_non_partito');
    expect(rimessa).toHaveLength(1);
    expect(rimessa[0].a.p_lavoro).toBe(presa.p_lavoro);
    // Nel database va il motivo in parole semplici, lo stesso che legge il negozio; il testo tecnico solo nel log.
    expect(rimessa[0].a.p_motivo).toBe(MOTIVI.nonPartito);
    expect(String(rimessa[0].a.p_motivo)).not.toMatch(/n8n|N8N|segreto|\b5\d\d\b/);
    expect(riga()).toMatchObject({ sito_stato: 'da_collegare', lavoro_sito: null });

    const s = await statoPerIlNegozio(NEGOZIO);
    expect(s?.stato).toBe('da_collegare');
    // La stessa frase della risposta del pulsante: il riquadro la mostra una volta sola.
    expect(s?.motivo).toBe(MESSAGGI.nonPartito);
    expect(s?.motivo).toContain(NON_CONTATO);
    expect(s?.conto).toMatchObject({ usati: 0, tetto: 10, rimasti: 10 });
    expect(s && testoDelPulsante(s)).toBe('Riprova');
  });

  it('una corsa partita non si rimette: niente richiesta di non contarla', async () => {
    await generaIlSito(NEGOZIO);
    expect(chiamate('sito_dal_pulsante_non_partito')).toHaveLength(0);
  });
});

describe('④ la risposta dell’AD', () => {
  const PRIMO = { origine: 'ad', fascia: 'business', sottotitolo: 'Il sito di prima', pagine: [{ titolo: 'Home', percorso: '/', sezioni: [{ titolo: 'Benvenuti', testo: 'Il forno.', stato: 'da_confermare' }] }], daConfermare: [], fonti: [], note: [], pubblicata: false };
  const L = '22222222-3333-4444-8555-666666666666';
  const inCorsoColPrimo = () => {
    stato.db.tabelle.siti_dal_pulsante = [{ seller_id: NEGOZIO, nome_attivita: 'Forno di Prova', fascia: 'business', sito: PRIMO, sito_stato: 'in_corso', lavoro_sito: L, sito_errore: null, sito_il: '2026-12-01T10:00:00.000Z', aggiornato_il: new Date().toISOString() }];
  };

  it('con un prezzo o un telefono va in errore: il sito di prima resta online, e la pagina lo dice in parole semplici', async () => {
    for (const sbagliato of [
      { perche: [{ titolo: 'Prezzi onesti', testo: 'Il pane costa 3,50 € al chilo.' }] },
      { come_arrivare: 'Chiamateci allo 0523 123456 e vi spieghiamo la strada.' },
    ]) {
      inCorsoColPrimo();
      stato.lavori[L] = { stato: 'pronta', venditore: VENDITORE_DEL_PULSANTE, risultato: sitoBuono(sbagliato) };
      const s = await statoPerIlNegozio(NEGOZIO);
      expect(riga()?.sito_stato, JSON.stringify(sbagliato)).toBe('errore');
      expect(riga()?.sito, JSON.stringify(sbagliato)).toEqual(PRIMO);
      expect(s?.online).toBe(true);
      expect(s?.indirizzo).toBe('https://www.mycity-marketplace.com/sito/forno-di-prova-0de1905e');
      // Quinto collaudo: il motivo non dice più «che non ci hai dato», perché il controllo scarta ogni prezzo o telefono.
      expect(s?.motivo).toBe(MOTIVI.nonAmmesso);
      expect(s?.motivo).not.toMatch(/non ci hai dato/);
      expect(JSON.stringify(s)).not.toContain(L);
    }
  });

  it('giusta: va online al posto di quella di prima, con le pagine dello standard', async () => {
    inCorsoColPrimo();
    stato.lavori[L] = { stato: 'pronta', venditore: VENDITORE_DEL_PULSANTE, risultato: sitoBuono() };
    const s = await statoPerIlNegozio(NEGOZIO);
    expect(riga()?.sito_stato).toBe('pronto');
    const sito = riga()?.sito as { sottotitolo: string; fascia: string; pagine: { percorso: string }[] };
    expect(sito.sottotitolo).toBe('Forno a legna in Via Roma');
    expect(sito.fascia).toBe('business');
    expect(sito.pagine.map((p) => p.percorso)).toEqual(['/', '/il-locale', '/cosa-offriamo', '/in-citta', '/contatti']);
    expect(s?.stato).toBe('pronto');
    expect(s && testoDelPulsante(s)).toBe('Rifai il sito');
  });

  it('una risposta firmata da un altro venditore di sistema non entra: la corsa resta in corso', async () => {
    inCorsoColPrimo();
    stato.lavori[L] = { stato: 'pronta', venditore: VENDITORE_DEI_PIANI, risultato: sitoBuono() };
    await statoPerIlNegozio(NEGOZIO);
    expect(riga()?.sito_stato).toBe('in_corso');
    expect(riga()?.sito).toEqual(PRIMO);
  });

  it('il negozio ha cambiato nome: il sito di prima resta al suo indirizzo mentre l’AD scrive e se il nuovo va storto; il nome nuovo arriva col sito nuovo', async () => {
    const VECCHIO = 'https://www.mycity-marketplace.com/sito/forno-di-prova-0de1905e';
    const NUOVO = 'https://www.mycity-marketplace.com/sito/forno-nuovo-0de1905e';
    const profilo = (stato.db.tabelle.profiles as Riga[])[0];

    // Il sito di prima è online; il negozio cambia nome e preme «Rifai il sito».
    stato.db.tabelle.siti_dal_pulsante = [{ seller_id: NEGOZIO, nome_attivita: 'Forno di Prova', nome_richiesto: null, fascia: 'business', sito: PRIMO, sito_stato: 'pronto', lavoro_sito: null, sito_errore: null, sito_il: '2026-12-01T10:00:00.000Z', aggiornato_il: new Date().toISOString() }];
    profilo.store_name = 'Forno Nuovo';
    const premuto = await generaIlSito(NEGOZIO);
    expect(premuto.esito).toBe('partito');
    expect(riga()?.nome_attivita).toBe('Forno di Prova');
    expect(riga()?.nome_richiesto).toBe('Forno Nuovo');
    expect(premuto.esito === 'partito' && premuto.stato.indirizzo).toBe(VECCHIO);
    expect(stato.avviati[0].prima).toMatchObject({ nome: 'Forno Nuovo' });
    const lavoro = riga()?.lavoro_sito as string;

    // Il nuovo va storto: il sito di prima resta dov'era, col suo nome.
    stato.lavori[lavoro] = { stato: 'pronta', venditore: VENDITORE_DEL_PULSANTE, risultato: sitoBuono({ come_arrivare: 'Chiamateci allo 0523 123456.' }) };
    const storto = await statoPerIlNegozio(NEGOZIO);
    expect(riga()?.sito_stato).toBe('errore');
    expect(riga()?.nome_attivita).toBe('Forno di Prova');
    expect(riga()?.nome_richiesto).toBeNull();
    expect(storto?.indirizzo).toBe(VECCHIO);

    // Riprova, e questa volta il sito è giusto: sito e nome nuovi vanno online insieme.
    expect((await generaIlSito(NEGOZIO)).esito).toBe('partito');
    const secondo = riga()?.lavoro_sito as string;
    stato.lavori[secondo] = { stato: 'pronta', venditore: VENDITORE_DEL_PULSANTE, risultato: sitoBuono() };
    const giusto = await statoPerIlNegozio(NEGOZIO);
    expect(riga()?.sito_stato).toBe('pronto');
    expect(riga()?.nome_attivita).toBe('Forno Nuovo');
    expect(riga()?.nome_richiesto).toBeNull();
    expect(giusto?.indirizzo).toBe(NUOVO);
  });

  it('l’AD dice errore: nel database va il motivo semplice, il testo tecnico no', async () => {
    inCorsoColPrimo();
    stato.lavori[L] = { stato: 'errore', errore: 'manca N8N_SCHEDA_SEGRETO · n8n ha risposto 503' };
    const s = await statoPerIlNegozio(NEGOZIO);
    expect(riga()?.sito_stato).toBe('errore');
    expect(riga()?.sito_errore).toBe(MOTIVI.nonFinito);
    expect(riga()?.sito).toEqual(PRIMO);
    expect(s?.motivo).toBe(MOTIVI.nonFinito);
    // Quinto collaudo: senza le date, che a volte hanno «503» nei millesimi di secondo e facevano fallire la prova.
    const senzaDate = JSON.stringify(stato.db.tabelle.siti_dal_pulsante, (k, v) => (k === 'aggiornato_il' || k === 'sito_il' ? undefined : v));
    expect(senzaDate).not.toMatch(/N8N|n8n|503/);
  });

  // Collaudo del 10/12 (T1, T1b): un esito che arriva tardi non va online sopra una corsa già chiusa.
  const SECONDO = 'Il sito scritto tardi';
  const tardivo = () => ({ stato: 'pronta', venditore: VENDITORE_DEL_PULSANTE, risultato: sitoBuono({ titolo: SECONDO }) });
  it('esito tardivo, con la corsa già chiusa in errore (i 45 minuti): non va online, il sito di prima resta', async () => {
    inCorsoColPrimo();
    Object.assign((stato.db.tabelle.siti_dal_pulsante as Riga[])[0], { sito_stato: 'errore', sito_errore: MOTIVI.fuoriTempo });
    stato.lavori[L] = tardivo();
    const s = await statoPerIlNegozio(NEGOZIO);
    expect(riga()).toMatchObject({ sito_stato: 'errore', sito: PRIMO });
    expect(s?.stato).toBe('errore');
  });
  it('esito tardivo, con la corsa chiusa da un’altra richiesta MENTRE l’esito arriva: non va online', async () => {
    inCorsoColPrimo();
    stato.lavori[L] = () => {
      // Un'altra pagina, nello stesso istante, chiude la corsa per i 45 minuti.
      Object.assign((stato.db.tabelle.siti_dal_pulsante as Riga[])[0], { sito_stato: 'errore', sito_errore: MOTIVI.fuoriTempo });
      return tardivo();
    };
    const s = await statoPerIlNegozio(NEGOZIO);
    expect(riga()).toMatchObject({ sito_stato: 'errore', sito: PRIMO });
    // E la pagina dice com'è davvero: errore, non un «pronto» che nel database non è entrato.
    expect(s?.stato).toBe('errore');
  });
  it('esito tardivo di una corsa vecchia, mentre ne è partita una nuova: non prende il posto di niente', async () => {
    inCorsoColPrimo();
    const NUOVO_LAVORO = '33333333-4444-4555-8666-777777777777';
    stato.lavori[L] = () => {
      Object.assign((stato.db.tabelle.siti_dal_pulsante as Riga[])[0], { lavoro_sito: NUOVO_LAVORO });
      return tardivo();
    };
    await statoPerIlNegozio(NEGOZIO);
    expect(riga()).toMatchObject({ sito_stato: 'in_corso', lavoro_sito: NUOVO_LAVORO, sito: PRIMO });
  });

  it('dopo 45 minuti senza risposta la corsa va in errore, così il negozio può riprovare', async () => {
    inCorsoColPrimo();
    (stato.db.tabelle.siti_dal_pulsante as Riga[])[0].aggiornato_il = new Date(Date.now() - 46 * 60_000).toISOString();
    const s = await statoPerIlNegozio(NEGOZIO);
    expect(riga()?.sito_stato).toBe('errore');
    expect(s?.motivo).toBe(MOTIVI.fuoriTempo);
    expect(riga()?.sito_errore).toBe(MOTIVI.fuoriTempo);
  });
});

describe('⑦ conta solo il sito che arriva (Nicola, 10/12 alle 11:57)', () => {
  /** Il negozio preme: la corsa è presa, conta 1 nel mese e 1 nel giorno. Restituisce il codice del lavoro. */
  const premi = async () => {
    expect((await generaIlSito(NEGOZIO)).esito).toBe('partito');
    expect([stato.usati, stato.oggi]).toEqual([1, 1]);
    return riga()?.lavoro_sito as string;
  };
  const restituzioni = () => chiamate('sito_dal_pulsante_senza_sito');

  it.each([
    ['l’AD dice errore', (l: string) => { stato.lavori[l] = { stato: 'errore', errore: 'routine ferma' }; }, MOTIVI.nonFinito],
    ['il sito dell’AD non regge i controlli', (l: string) => { stato.lavori[l] = { stato: 'pronta', venditore: VENDITORE_DEL_PULSANTE, risultato: sitoBuono({ come_arrivare: 'Chiamateci allo 0523 123456.' }) }; }, MOTIVI.nonAmmesso],
    ['45 minuti senza sito (n8n non ha mai avuto il lavoro)', () => { (riga() as Riga).aggiornato_il = new Date(Date.now() - 46 * 60_000).toISOString(); }, MOTIVI.fuoriTempo],
  ])('%s: la pressione del mese torna, il posto del giorno resta usato, e il riquadro lo dice', async (_caso, finisci, motivo) => {
    const lavoro = await premi();
    finisci(lavoro);
    const s = await statoPerIlNegozio(NEGOZIO);
    expect(restituzioni()).toHaveLength(1);
    expect(restituzioni()[0].a).toEqual({ p_lavoro: lavoro, p_motivo: motivo });
    expect(stato.usati).toBe(0);
    expect(stato.oggi).toBe(1);
    // Il conto sale subito, nella stessa lettura che chiude la corsa.
    expect(s?.conto).toMatchObject({ usati: 0, tetto: 10, rimasti: 10 });
    expect(s?.stato).toBe('errore');
    expect(s?.motivo).toBe(motivo);
    expect(s?.motivo).toContain(NON_CONTATO);
    expect(s && testoDelPulsante(s)).toBe('Riprova');
  });

  it('prima dei 45 minuti, senza esito, la corsa resta in corso e conta: nessuna restituzione', async () => {
    await premi();
    (riga() as Riga).aggiornato_il = new Date(Date.now() - 44 * 60_000).toISOString();
    const s = await statoPerIlNegozio(NEGOZIO);
    expect(restituzioni()).toHaveLength(0);
    expect(s?.stato).toBe('in_corso');
    expect(stato.usati).toBe(1);
  });

  it('il sito che arriva conta: nessuna restituzione', async () => {
    const lavoro = await premi();
    stato.lavori[lavoro] = { stato: 'pronta', venditore: VENDITORE_DEL_PULSANTE, risultato: sitoBuono() };
    const s = await statoPerIlNegozio(NEGOZIO);
    expect(s?.stato).toBe('pronto');
    expect(restituzioni()).toHaveLength(0);
    expect(stato.usati).toBe(1);
  });

  it('chiusa due volte (due letture insieme, poi una terza): la pressione torna una volta sola', async () => {
    const lavoro = await premi();
    stato.lavori[lavoro] = { stato: 'errore', errore: 'routine ferma' };
    const [a, b] = await Promise.all([statoPerIlNegozio(NEGOZIO), statoPerIlNegozio(NEGOZIO)]);
    const dopoDue = restituzioni().length;
    await statoPerIlNegozio(NEGOZIO);
    expect(stato.usati).toBe(0);
    expect([a?.conto?.usati, b?.conto?.usati]).toEqual([0, 0]);
    // La terza lettura trova la corsa già chiusa e non chiede niente al database. Che due chiusure insieme
    // restituiscano una volta sola lo tiene il database: tests/sql/rls/il-sito-dal-pulsante-due-clic-insieme.test.sql (C).
    expect(restituzioni().length).toBe(dopoDue);
    expect(riga()).toMatchObject({ sito_stato: 'errore', sito_errore: MOTIVI.nonFinito });
  });

  it('mentre si chiude senza sito, un’altra lettura l’ha già chiusa col sito: la pagina dice com’è davvero', async () => {
    const lavoro = await premi();
    stato.lavori[lavoro] = () => {
      // Un'altra lettura, nello stesso istante, ha portato online il sito di questa corsa.
      Object.assign(riga() as Riga, { sito_stato: 'pronto', sito: sitoBuono(), sito_il: new Date().toISOString() });
      return { stato: 'errore', errore: 'risposta vecchia' };
    };
    const s = await statoPerIlNegozio(NEGOZIO);
    expect(restituzioni()[0]?.a).toEqual({ p_lavoro: lavoro, p_motivo: MOTIVI.nonFinito });
    expect(stato.usati).toBe(1);
    expect(s?.stato).toBe('pronto');
    expect(s?.motivo).toBeNull();
  });

  it('il database che non chiude la corsa: resta in corso, e si riprova al controllo dopo', async () => {
    const lavoro = await premi();
    stato.lavori[lavoro] = { stato: 'errore', errore: 'routine ferma' };
    const { adminFinto } = await import('./_sito-dal-pulsante-finto');
    const { aggiornaIlSitoDelPulsante } = await import('@/lib/agenzia/sito-dal-pulsante');
    const base = adminFinto(stato);
    const guasto = { ...base, rpc: async (nome: string, a: Record<string, unknown>) => (nome === 'sito_dal_pulsante_senza_sito' ? { data: null, error: { message: 'guasto' } } : base.rpc(nome, a)) };
    const x = await aggiornaIlSitoDelPulsante(guasto as never, { ...(riga() as Riga) } as never);
    expect(x.sito_stato).toBe('in_corso');
    expect(stato.usati).toBe(1);
  });
});

describe('⑤ chi non preme', () => {
  it('chi ha già il sito dal suo ordine di SDG (o dal lavoro consegnato) non preme; un ordine senza il sito sì', async () => {
    stato.db.tabelle.ordini_sdg = [{ seller_id: NEGOZIO, dati_attivita: { servizi: ['sito_web', 'social'] } }];
    expect(await generaIlSito(NEGOZIO)).toEqual({ esito: 'escluso', messaggio: MESSAGGI.dallOrdine });
    expect(chiamate('chiedi_sito_dal_pulsante')).toHaveLength(0);

    stato.db.tabelle.ordini_sdg = [{ seller_id: NEGOZIO, dati_attivita: { servizi: ['social'] } }];
    expect((await generaIlSito(NEGOZIO)).esito).toBe('partito');

    stato.db.tabelle.profiles.push({ id: SDG_ID, role: 'seller', store_name: 'SDG Agenzia', approval_status: 'approved' });
    expect(await generaIlSito(SDG_ID)).toEqual({ esito: 'escluso', messaggio: MESSAGGI.dallOrdine });
  });

  it('sospeso, respinto, archiviato, senza nome, o non è un negozio: niente corsa', async () => {
    const casi: [Record<string, unknown>, boolean, string][] = [
      [{ approval_status: 'suspended' }, false, MESSAGGI.negozioFermo],
      [{ approval_status: 'rejected' }, false, MESSAGGI.negozioFermo],
      [{}, true, MESSAGGI.negozioFermo],
      [{ store_name: '   ' }, false, MESSAGGI.senzaNome],
      [{ role: 'buyer' }, false, MESSAGGI.soloNegozi],
      // Collaudo del 10/12 (T6): l'admin passa dalla porta dei negozi, ma il sito si genera solo per un negozio.
      [{ role: 'admin' }, false, MESSAGGI.soloNegozi],
    ];
    for (const [cambio, archiviata, messaggio] of casi) {
      stato.db = preparaDb();
      Object.assign(stato.db.tabelle.profiles[0], cambio);
      stato.archiviata = archiviata;
      stato.chiamate = [];
      expect(await generaIlSito(NEGOZIO), JSON.stringify(cambio)).toEqual({ esito: 'escluso', messaggio });
      expect(chiamate('chiedi_sito_dal_pulsante'), JSON.stringify(cambio)).toHaveLength(0);
    }
  });

  it('se non si sa se è archiviato, non parte niente: una corsa sbagliata costa un lavoro dell’AD', async () => {
    stato.archiviata = null;
    expect((await generaIlSito(NEGOZIO)).esito).toBe('guasto');
    expect(stato.avviati).toHaveLength(0);
  });

  it('prima della migrazione la tabella non c’è: il pulsante è spento, nessuna corsa', async () => {
    stato.db.tabelleMancanti = ['siti_dal_pulsante'];
    expect(await generaIlSito(NEGOZIO)).toEqual({ esito: 'spento', messaggio: MESSAGGI.spento });
    expect((await statoPerIlNegozio(NEGOZIO))?.acceso).toBe(false);
    expect(stato.avviati).toHaveLength(0);
  });
});

describe('⑥ la rotta e le parole della pagina', () => {
  const chiama = async (metodo: 'GET' | 'POST') => {
    const r = await (metodo === 'GET' ? rotta.GET : rotta.POST)(new Request('https://www.mycity-marketplace.com/api/seller/sito-generato', { method: metodo }) as never, undefined as never);
    return { status: r.status, corpo: (await r.json()) as { ok: boolean; data?: Record<string, unknown>; error?: { message: string } } };
  };

  // Collaudo del 10/12 (grave 2): il negozio in verifica entra nelle pagine dei servizi. Col middleware VERO.
  it('negozio in verifica: la GET risponde «riquadro nascosto», la POST è chiusa, e nessuna corsa parte', async () => {
    Object.assign((stato.db.tabelle.profiles as Riga[])[0], { is_approved: false, approval_status: 'pending', approval_requested_at: '2026-12-08T10:00:00Z' });
    const g = await chiama('GET');
    expect(g.status).toBe(200);
    expect(g.corpo.data).toMatchObject({ acceso: true, puoGenerare: false, perche: MESSAGGI.nonApprovato, conto: null });
    const p = await chiama('POST');
    expect(p.status).toBe(403);
    expect(chiamate('chiedi_sito_dal_pulsante')).toHaveLength(0);
    expect(chiamate('conto_sito_dal_pulsante')).toHaveLength(0);
    expect(stato.avviati).toHaveLength(0);
  });

  it('admin: entra dalla porta dei negozi ma non preme, e il riquadro non si mostra', async () => {
    Object.assign((stato.db.tabelle.profiles as Riga[])[0], { role: 'admin' });
    const g = await chiama('GET');
    expect(g.status).toBe(200);
    // Quinto collaudo: nessun «perché» (non è un negozio in attesa), così il riquadro non si mostra.
    expect(g.corpo.data).toMatchObject({ puoGenerare: false, perche: null });
    const p = await chiama('POST');
    expect(p.status).toBe(409);
    expect(p.corpo.error?.message).toBe(MESSAGGI.soloNegozi);
    expect(chiamate('chiedi_sito_dal_pulsante')).toHaveLength(0);
    expect(stato.avviati).toHaveLength(0);
  });

  it('chi non è entrato: 401, e niente letture', async () => {
    stato.utente = '';
    expect((await chiama('GET')).status).toBe(401);
    expect((await chiama('POST')).status).toBe(401);
    expect(stato.chiamate).toHaveLength(0);
  });

  it('i tetti detti dal database arrivano al negozio in parole semplici, e nessun lavoro parte', async () => {
    stato.risposta = { data: { esito: 'tetto_mese', usati: 10, tetto: 10, oggi: 3, tetto_giorno: 10, oggi_negozio: 1, tetto_negozio_giorno: 3 }, error: null };
    let r = await chiama('POST');
    expect(r.status).toBe(409);
    expect(r.corpo.error?.message).toBe(MESSAGGI.tettoMese(10, 10, false));
    // Ricollaudo del 10/12 (B2-d): la frase del server è la stessa che il riquadro scrive sotto il pulsante a tetto
    // pieno. Se si staccano, la pagina aperta da prima la mostrerebbe due volte con parole diverse.
    expect(r.corpo.error?.message).toBe(fraseDelConto({ conto: { usati: 10, tetto: 10, rimasti: 0, oggiCePosto: true, provatiOggi: 1, tettoOggi: 3 }, online: false, abbonato: false }));
    // Quinto collaudo: le volte vere, non il tetto. Un abbonato tornato alla versione gratis con 15 siti nel mese.
    stato.risposta = { data: { esito: 'tetto_mese', usati: 15, tetto: 10, oggi: 3, tetto_giorno: 10, oggi_negozio: 1, tetto_negozio_giorno: 3 }, error: null };
    r = await chiama('POST');
    expect(r.corpo.error?.message).toBe('Questo mese hai già fatto il sito 15 volte: il massimo della versione gratis è 10. Dal primo del mese prossimo puoi rifarlo.');
    // Nono collaudo: il database dice «tetto del mese» senza il conto (una risposta tagliata). La frase usa la copia
    // del tetto nel codice: 10 per la versione gratis (Nicola, 10/12/2026).
    stato.risposta = { data: { esito: 'tetto_mese' }, error: null };
    r = await chiama('POST');
    expect(r.corpo.error?.message).toBe('Questo mese hai già fatto il sito 10 volte: il massimo della versione gratis è 10. Dal primo del mese prossimo puoi rifarlo.');
    stato.risposta = { data: { esito: 'tetto_giorno', usati: 2, tetto: 10, oggi: 10, tetto_giorno: 10, oggi_negozio: 1, tetto_negozio_giorno: 3 }, error: null };
    r = await chiama('POST');
    expect(r.status).toBe(409);
    expect(r.corpo.error?.message).toBe('Oggi i siti sono finiti: riprova domani.');
    expect(stato.avviati).toHaveLength(0);
  });

  // Nono collaudo — Nicola, 10/12/2026: «tieni 10 modifiche al mese gratis e nell'abbonamento invece sono
  // illimitate». Il database manda `tetto: null` all'abbonato; il server lo porta alla pagina com'è, senza inventare
  // un numero del mese. Restano le 3 pressioni al giorno.
  it('l’abbonato: il conto arriva senza tetto del mese, e la riga dice «quando vuoi, fino a 3 volte al giorno»', async () => {
    stato.db.tabelle.abbonamenti_servizi = [{ seller_id: NEGOZIO, stato: 'past_due', fascia: 'premium' }];
    stato.usati = 120; stato.oggiNegozio = 1;
    const g = await chiama('GET');
    expect(g.status).toBe(200);
    const s = g.corpo.data as Parameters<typeof fraseDelConto>[0];
    expect(s.conto).toEqual({ usati: 120, tetto: null, rimasti: null, oggiCePosto: true, provatiOggi: 1, tettoOggi: 3 });
    expect(pulsanteFermo(s.conto)).toBe(false);
    expect(fraseDelConto(s)).toBe('Con l’abbonamento puoi generarlo quando vuoi, fino a 3 volte al giorno.');
    // La quarta del giorno: il database risponde col tetto del negozio, e il negozio legge il motivo vero.
    stato.risposta = { data: { esito: 'tetto_negozio_giorno', usati: 120, tetto: null, oggi: 4, tetto_giorno: 10, oggi_negozio: 3, tetto_negozio_giorno: 3 }, error: null };
    const r = await chiama('POST');
    expect(r.status).toBe(409);
    expect(r.corpo.error?.message).toBe('Oggi hai già provato 3 volte: riprova domani.');
    // Un «tetto del mese» per l'abbonato senza numero (un database fuori passo): nessun numero inventato.
    stato.risposta = { data: { esito: 'tetto_mese', usati: 120, tetto: null, oggi: 4, tetto_giorno: 10, oggi_negozio: 1, tetto_negozio_giorno: 3 }, error: null };
    const m = await chiama('POST');
    expect(m.corpo.error?.message).toBe(MESSAGGI.guasto);
    expect(m.corpo.error?.message).not.toMatch(/\d+ volte|massimo/);
    expect(stato.avviati).toHaveLength(0);
  });

  it('un conto senza il campo del tetto, o col tetto scritto male, non si legge: la pagina non mostra numeri', async () => {
    for (const tetto of [undefined, '10', Number.NaN]) {
      stato.risposta = { data: { esito: 'in_corso', usati: 1, ...(tetto === undefined ? {} : { tetto }), oggi: 1, tetto_giorno: 10, oggi_negozio: 1, tetto_negozio_giorno: 3 }, error: null };
      const r = await generaIlSito(NEGOZIO);
      expect(r.esito === 'gia_in_corso' && r.stato.conto, String(tetto)).toBeNull();
    }
    // Controprova: il `null` scritto dal database è l'abbonato, e il conto si legge.
    stato.risposta = { data: { esito: 'in_corso', usati: 1, tetto: null, oggi: 1, tetto_giorno: 10, oggi_negozio: 1, tetto_negozio_giorno: 3 }, error: null };
    const r = await generaIlSito(NEGOZIO);
    expect(r.esito === 'gia_in_corso' && r.stato.conto).toEqual({ usati: 1, tetto: null, rimasti: null, oggiCePosto: true, provatiOggi: 1, tettoOggi: 3 });
  });

  it('partito → 200 con lo stato «in corso»; n8n giù → 503 col messaggio; lo stato non porta mai il codice del lavoro', async () => {
    let r = await chiama('POST');
    expect(r.status).toBe(200);
    expect((r.corpo.data?.stato as { stato: string }).stato).toBe('in_corso');
    const g = await chiama('GET');
    expect(g.status).toBe(200);
    expect(g.corpo.data).toMatchObject({ acceso: true, puoGenerare: true, stato: 'in_corso', conto: { usati: 1, tetto: 10, rimasti: 9, oggiCePosto: true } });
    expect(JSON.stringify(g.corpo)).not.toContain(stato.avviati[0].lavoro);

    stato.db = preparaDb();
    stato.esitoAvvio = { ok: false, errore: 'n8n non risponde' };
    r = await chiama('POST');
    expect(r.status).toBe(503);
    expect(r.corpo.error?.message).toBe(MESSAGGI.nonPartito);
  });

  it('le frasi del riquadro: il conto, il tetto pieno, il pulsante, il controllo ogni 21 secondi solo mentre l’AD scrive', () => {
    const libero = { provatiOggi: 0, tettoOggi: 3 };
    expect(fraseDelConto({ conto: { usati: 1, tetto: 10, rimasti: 9, oggiCePosto: true, ...libero }, online: true, abbonato: false })).toBe('Puoi rifarlo ancora 9 volte su 10 questo mese.');
    // L'abbonato non ha un tetto del mese (Nicola, 10/12/2026): niente «N volte su M questo mese», a 30 come a 120.
    expect(fraseDelConto({ conto: { usati: 30, tetto: null, rimasti: null, oggiCePosto: true, ...libero }, online: true, abbonato: true })).toBe('Con l’abbonamento puoi rifarlo quando vuoi, fino a 3 volte al giorno.');
    expect(fraseDelConto({ conto: { usati: 120, tetto: null, rimasti: null, oggiCePosto: true, provatiOggi: 2, tettoOggi: 3 }, online: false, abbonato: true })).toBe('Con l’abbonamento puoi generarlo quando vuoi, fino a 3 volte al giorno.');
    expect(fraseDelConto({ conto: { usati: 0, tetto: 10, rimasti: 10, oggiCePosto: true, ...libero }, online: false, abbonato: false })).toBe('Puoi generarlo ancora 10 volte su 10 questo mese.');
    expect(fraseDelConto({ conto: { usati: 10, tetto: 10, rimasti: 0, oggiCePosto: true, ...libero }, online: true, abbonato: false })).toBe('Questo mese hai già fatto il sito 10 volte: il massimo della versione gratis è 10. Dal primo del mese prossimo puoi rifarlo.');
    // Le volte vere, non il tetto: l'abbonato tornato alla versione gratis con 15 siti nel mese.
    expect(fraseDelConto({ conto: { usati: 15, tetto: 10, rimasti: 0, oggiCePosto: true, ...libero }, online: true, abbonato: false })).toBe('Questo mese hai già fatto il sito 15 volte: il massimo della versione gratis è 10. Dal primo del mese prossimo puoi rifarlo.');
    expect(fraseDelConto({ conto: null, online: false, abbonato: false })).toBeNull();
    expect(ogniQuantoRileggere({ stato: null })).toBe(21_000);
    expect(ogniQuantoRileggere({ stato: { stato: 'in_corso' } })).toBe(21_000);
    expect(ogniQuantoRileggere({ stato: { stato: 'pronto' } })).toBe(false);
    expect(ogniQuantoRileggere(undefined)).toBe(false);
    expect(testoDelPulsante({ stato: 'nessuno', online: false, motivo: null })).toBe('Genera il mio sito');
    expect(testoDelPulsante({ stato: 'pronto', online: true, motivo: null })).toBe('Rifai il sito');
    expect(testoDelPulsante({ stato: 'errore', online: true, motivo: MOTIVI.fuoriTempo })).toBe('Riprova');
    expect(ogniQuantoRicontrollare({ stato: 'in_corso' })).toBe(21_000);
    expect(ogniQuantoRicontrollare({ stato: 'pronto' })).toBe(false);
    expect(ogniQuantoRicontrollare(null)).toBe(false);
    // Niente sigle né codici in quello che legge il negozio.
    const testi = Object.values(MESSAGGI as Record<string, unknown>).filter((x): x is string => typeof x === 'string');
    // Collaudo del 10/12: nemmeno la sigla «AD» (e nemmeno nei motivi che la pagina rilegge).
    for (const m of [...testi, MESSAGGI.tettoMese(10, 10, false), MESSAGGI.tettoNegozio(3), ...Object.values(MOTIVI), ...Object.values(FRASI)]) {
      expect(m, m).not.toMatch(/n8n|AR-|\bSDG\b.*\d|[0-9a-f]{8}-[0-9a-f]{4}|business|premium|999z/i);
      expect(m, m).not.toMatch(/\bAD\b/);
    }
  });
});

describe('⑧ quinto collaudo (10/12)', () => {
  const restituzioni = () => chiamate('sito_dal_pulsante_senza_sito');
  const premi = async () => {
    expect((await generaIlSito(NEGOZIO)).esito).toBe('partito');
    return riga()?.lavoro_sito as string;
  };
  /** Il client del database che rifiuta di salvare il sito pronto, come Postgres con mezza emoji nel jsonb (22P02). */
  const nonSalvaIlSito = () => {
    const base = adminFinto(stato);
    return {
      ...base,
      from: (t: string) => {
        const q = base.from(t) as Record<string, unknown>;
        if (t === 'siti_dal_pulsante') {
          const rifiuto: Record<string, unknown> = {};
          rifiuto.eq = () => rifiuto;
          rifiuto.select = async () => ({ data: null, error: { code: '22P02', message: 'invalid input syntax for type json' } });
          q.update = () => rifiuto;
        }
        return q;
      },
    };
  };

  describe('G1 — un sito pronto che il database non salva non resta in corso per sempre', () => {
    it('prima dei 45 minuti si riprova; dopo, la corsa si chiude senza sito e la pressione del mese torna', async () => {
      const lavoro = await premi();
      stato.lavori[lavoro] = { stato: 'pronta', venditore: VENDITORE_DEL_PULSANTE, risultato: sitoBuono() };
      const admin = nonSalvaIlSito();
      const partita = Date.parse(String(riga()?.aggiornato_il));
      let x = await aggiornaIlSitoDelPulsante(admin as never, { ...(riga() as Riga) } as never, partita + 44 * 60_000);
      expect(x.sito_stato).toBe('in_corso');
      expect(restituzioni()).toHaveLength(0);
      expect(stato.usati).toBe(1);
      x = await aggiornaIlSitoDelPulsante(admin as never, { ...(riga() as Riga) } as never, partita + 46 * 60_000);
      expect(restituzioni().map((c) => c.a)).toEqual([{ p_lavoro: lavoro, p_motivo: MOTIVI.fuoriTempo }]);
      expect(x).toMatchObject({ sito_stato: 'errore', sito_errore: MOTIVI.fuoriTempo });
      expect(stato.usati).toBe(0);
    });

    // La prova del collaudatore (col/zz-collaudo-sito-bloccato.test.ts), con un database che rifiuta il sito e non
    // sa nemmeno rileggere la riga: alla pagina arriva la corsa chiusa, non «in preparazione».
    it('il database rifiuta il sito e la rilettura cade: dopo 45 minuti la corsa chiusa arriva comunque alla pagina', async () => {
      const rpc = vi.fn(async (_nome: string, _a: Record<string, unknown>) => ({ data: true, error: null }));
      const catena: Record<string, unknown> = {};
      catena.update = () => catena;
      catena.eq = () => catena;
      catena.select = async () => ({ data: null, error: { code: '22P02', message: 'invalid input syntax for type json' } });
      const admin = { rpc, from: () => catena };
      stato.lavori.L1 = { stato: 'pronta', venditore: VENDITORE_DEL_PULSANTE, risultato: sitoBuono() };
      const partita = Date.parse('2026-12-10T08:00:00.000Z');
      const corsa = { seller_id: NEGOZIO, nome_attivita: 'Forno di Prova', nome_richiesto: 'Forno di Prova', fascia: 'business', sito: null, sito_stato: 'in_corso', lavoro_sito: 'L1', sito_errore: null, sito_il: null, aggiornato_il: '2026-12-10T08:00:00.000Z' };
      expect((await aggiornaIlSitoDelPulsante(admin as never, corsa as never, partita + 3_600_000 / 2)).sito_stato).toBe('in_corso');
      expect(rpc).not.toHaveBeenCalled();
      const x = await aggiornaIlSitoDelPulsante(admin as never, corsa as never, partita + 2 * 3_600_000);
      expect(rpc.mock.calls).toEqual([['sito_dal_pulsante_senza_sito', { p_lavoro: 'L1', p_motivo: MOTIVI.fuoriTempo }]]);
      expect(x).toMatchObject({ sito_stato: 'errore', sito_errore: MOTIVI.fuoriTempo, nome_richiesto: null });
    });

    it('anche se la lettura dell’esito lancia: prima dei 45 minuti resta, dopo si chiude senza sito', async () => {
      const lavoro = await premi();
      stato.lavori[lavoro] = () => { throw new Error('lettura rotta'); };
      const partita = Date.parse(String(riga()?.aggiornato_il));
      const admin = adminFinto(stato);
      expect((await aggiornaIlSitoDelPulsante(admin as never, { ...(riga() as Riga) } as never, partita + 44 * 60_000)).sito_stato).toBe('in_corso');
      expect(restituzioni()).toHaveLength(0);
      const x = await aggiornaIlSitoDelPulsante(admin as never, { ...(riga() as Riga) } as never, partita + 46 * 60_000);
      expect(restituzioni().map((c) => c.a)).toEqual([{ p_lavoro: lavoro, p_motivo: MOTIVI.fuoriTempo }]);
      expect(x.sito_stato).toBe('errore');
      expect(stato.usati).toBe(0);
    });

    // La causa, alla fonte: i testi dell'AD escono ben formati e senza caratteri di controllo (vale anche per SDG).
    const pad = (t: string, n: number) => (t + ' buono'.repeat(200)).slice(0, n);
    const stringhe = (x: unknown): string[] =>
      typeof x === 'string' ? [x] : Array.isArray(x) ? x.flatMap(stringhe) : x && typeof x === 'object' ? Object.values(x).flatMap(stringhe) : [];
    /** Quello che Postgres accetta nel jsonb (niente mezze emoji, niente NUL), e niente caratteri di controllo. */
    const salvabile = (x: unknown) => stringhe(x).filter((t) => !t.isWellFormed() || /[\u0000-\u001f\u007f-\u009f]/.test(t));
    const offerta = (voce: string) => [{ categoria: 'Pane', descrizione: 'Il pane di ogni giorno.', voci: [voce], disegno: 'pane' }];
    it.each([
      ['un’emoji tagliata dal titolo (90)', { titolo: pad('Il forno a legna di Via Roma', 89) + '🍞 e oltre' }],
      ['un’emoji tagliata dall’occhiello (100)', { occhiello: pad('pane e focacce', 99) + '🥐 e oltre' }],
      ['un’emoji tagliata da una voce dell’offerta (70)', { offerta: offerta(pad('Pane di grano duro', 69) + '🥖 buono') }],
      ['un’emoji tagliata da un paragrafo (700)', { locale: { titolo: 'Il forno', paragrafi: [pad('Un forno di quartiere', 699) + '🍞 e oltre'] } }],
      ['un’emoji tagliata da un posto vicino (70)', { citta: { titolo: 'Via Roma', paragrafi: ['Una via del centro di Piacenza.'], vicino: [pad('Piazza Cavalli', 69) + '🐴 e oltre'] } }],
      ['mezza emoji già nella risposta', { sottotitolo: 'Pane caldo \uD83C ogni mattina, a due passi dal centro.' }],
      ['un carattere di controllo da U+0080 a U+009F', { momenti_intro: 'Dal primo pane\u0090 all’ultima focaccia.' }],
    ])('%s: il sito va online e si salva', (_caso, piu) => {
      const e = sitoDallaRisposta(sitoBuono(piu), 'business', 'Forno di Prova');
      expect(e.ok, e.ok ? '' : e.motivo).toBe(true);
      expect(e.ok && salvabile(e.sito)).toEqual([]);
    });

    it('un NUL dentro una fonte non arriva al database', () => {
      const e = sitoDallaRisposta({ ...sitoBuono(), fonti: ['https://www.comune.piacenza.it/a\u0000b'] }, 'business', 'Forno di Prova');
      expect(e.ok ? salvabile(e.sito) : []).toEqual([]);
    });
  });

  describe('3 pressioni al giorno per negozio (Nicola, 10/12 alle 13:14)', () => {
    it('la 4ª pressione: 409 con la sua frase, diversa da quella del giorno di tutti, e nessun lavoro parte', async () => {
      stato.risposta = { data: { esito: 'tetto_negozio_giorno', usati: 0, tetto: 10, oggi: 5, tetto_giorno: 10, oggi_negozio: 3, tetto_negozio_giorno: 3 }, error: null };
      expect(await generaIlSito(NEGOZIO)).toEqual({ esito: 'tetto_negozio_giorno', messaggio: 'Oggi hai già provato 3 volte: riprova domani.' });
      const r = await rotta.POST(new Request('https://www.mycity-marketplace.com/api/seller/sito-generato', { method: 'POST' }) as never, undefined as never);
      const corpo = (await r.json()) as { error?: { message: string } };
      expect(r.status).toBe(409);
      expect(corpo.error?.message).toBe(fraseTettoNegozio(3));
      expect(corpo.error?.message).not.toBe(OGGI_FINITO);
      // La stessa frase che il riquadro scrive sotto il pulsante: la pagina aperta da prima la mostra una volta.
      expect(corpo.error?.message).toBe(fraseDelConto({ conto: { usati: 0, tetto: 10, rimasti: 10, oggiCePosto: true, provatiOggi: 3, tettoOggi: 3 }, online: false, abbonato: false }));
      expect(stato.avviati).toHaveLength(0);
    });

    it('il conto per la pagina: la restituita conta nei 3, la rimessa subito no', async () => {
      const lavoro = await premi();
      expect((await statoPerIlNegozio(NEGOZIO))?.conto).toMatchObject({ provatiOggi: 1, tettoOggi: 3 });
      stato.lavori[lavoro] = { stato: 'errore', errore: 'routine ferma' };
      expect((await statoPerIlNegozio(NEGOZIO))?.conto).toMatchObject({ usati: 0, provatiOggi: 1, tettoOggi: 3 });
      stato.esitoAvvio = { ok: false, errore: 'n8n spento' };
      expect((await generaIlSito(NEGOZIO)).esito).toBe('non_partito');
      expect((await statoPerIlNegozio(NEGOZIO))?.conto).toMatchObject({ usati: 0, provatiOggi: 1 });
    });

    it('una riga sola sotto il pulsante: prima il mese, poi i 3 del negozio, poi il giorno di tutti', () => {
      const conto = (piu: object) => ({ usati: 3, tetto: 10, rimasti: 7, oggiCePosto: true, provatiOggi: 1, tettoOggi: 3, ...piu });
      const riga1 = (piu: object) => fraseDelConto({ conto: conto(piu), online: true, abbonato: false });
      expect(riga1({ rimasti: 0, usati: 10, provatiOggi: 3, oggiCePosto: false })).toBe(fraseTettoMese(10, 10, false));
      expect(riga1({ provatiOggi: 3, oggiCePosto: false })).toBe(fraseTettoNegozio(3));
      expect(riga1({ oggiCePosto: false })).toBe(OGGI_FINITO);
      expect(riga1({})).toBe('Puoi rifarlo ancora 7 volte su 10 questo mese.');
      expect(pulsanteFermo(conto({ provatiOggi: 3 }))).toBe(true);
      expect(pulsanteFermo(conto({ oggiCePosto: false }))).toBe(true);
      expect(pulsanteFermo(conto({ rimasti: 0 }))).toBe(true);
      expect(pulsanteFermo(conto({}))).toBe(false);
      expect(pulsanteFermo(null)).toBe(false);
      // L'abbonato (Nicola, 10/12/2026): nessun tetto del mese, lo fermano solo i due tetti del giorno.
      expect(pulsanteFermo(conto({ usati: 100, tetto: null, rimasti: null }))).toBe(false);
      expect(pulsanteFermo(conto({ usati: 100, tetto: null, rimasti: null, provatiOggi: 3 }))).toBe(true);
      expect(pulsanteFermo(conto({ usati: 100, tetto: null, rimasti: null, oggiCePosto: false }))).toBe(true);
      // Il motivo dice solo il fatto: «puoi riprovare» lo dice (o no) la riga sotto il pulsante.
      for (const m of Object.values(MOTIVI)) expect(m).not.toMatch(/riprov/i);
    });
  });

  describe('la corsa che n8n di sicuro non ha', () => {
    it('il database non la rimette al primo colpo: si riprova una volta, e la risposta è «non partito»', async () => {
      stato.esitoAvvio = { ok: false, errore: 'n8n spento' };
      stato.guasti = { sito_dal_pulsante_non_partito: 1 };
      expect((await generaIlSito(NEGOZIO)).esito).toBe('non_partito');
      expect(chiamate('sito_dal_pulsante_non_partito')).toHaveLength(2);
      expect(riga()).toMatchObject({ sito_stato: 'da_collegare', lavoro_sito: null });
    });

    it('non la rimette nemmeno al secondo: il negozio vede solo «in preparazione», com’è nel database', async () => {
      stato.esitoAvvio = { ok: false, errore: 'n8n spento' };
      stato.guasti = { sito_dal_pulsante_non_partito: 2 };
      const r = await generaIlSito(NEGOZIO);
      expect(r.esito).toBe('partito');
      expect(r.esito === 'partito' && r.stato).toMatchObject({ stato: 'in_corso', motivo: null });
      expect(riga()?.sito_stato).toBe('in_corso');
    });

    it('un errore DOPO il sì di n8n non rimette mai la corsa', async () => {
      stato.db.tabelle.siti_dal_pulsante = [{ seller_id: NEGOZIO, nome_attivita: 'Forno di Prova', nome_richiesto: null, fascia: 'business', sito: { pagine: [{ titolo: 'Home', percorso: '/', sezioni: [] }] }, sito_stato: 'pronto', lavoro_sito: null, sito_errore: null, sito_il: '2026-12-01T10:00:00.000Z', aggiornato_il: '2026-12-01T10:00:00.000Z' }];
      stato.appUrlRotto = true;
      const r = await generaIlSito(NEGOZIO);
      expect(stato.avviati).toHaveLength(1);
      expect(chiamate('sito_dal_pulsante_non_partito')).toHaveLength(0);
      expect(r.esito).not.toBe('non_partito');
      expect(riga()?.sito_stato).toBe('in_corso');
    });
  });

  it('N2: il sito pronto che arriva dopo i 45 minuti, se la corsa è ancora in corso, va online e conta', async () => {
    const lavoro = await premi();
    (riga() as Riga).aggiornato_il = new Date(Date.now() - 50 * 60_000).toISOString();
    stato.lavori[lavoro] = { stato: 'pronta', venditore: VENDITORE_DEL_PULSANTE, risultato: sitoBuono() };
    const s = await statoPerIlNegozio(NEGOZIO);
    expect(s?.stato).toBe('pronto');
    expect(restituzioni()).toHaveLength(0);
    expect(stato.usati).toBe(1);
  });

  it('il lavoro a orario lascia al pulsante almeno 20 secondi, anche quando gli ordini hanno preso tutto', () => {
    expect(tempoPerIlPulsante(0)).toBe(120_000);
    expect(tempoPerIlPulsante(50_000)).toBe(70_000);
    expect(tempoPerIlPulsante(110_000)).toBe(20_000);
    expect(tempoPerIlPulsante(200_000)).toBe(20_000);
  });

  it('l’avviso dopo una pressione: le frasi nostre passano, i testi tecnici no', () => {
    expect(avvisoDelPulsante(409, fraseTettoNegozio(3))).toBe(fraseTettoNegozio(3));
    expect(avvisoDelPulsante(429, 'Too many requests')).toBe(FRASI.troppiClic);
    expect(avvisoDelPulsante(503, MOTIVI.nonPartito)).toBe(MOTIVI.nonPartito);
    expect(avvisoDelPulsante(503, 'Service temporarily unavailable')).toBe(FRASI.guasto);
    expect(avvisoDelPulsante(500, undefined)).toBe(FRASI.guasto);
  });
});
