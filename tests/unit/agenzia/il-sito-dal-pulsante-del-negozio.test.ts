import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { nuovoDb, supabaseFinto, type DbFinto } from './_supabase-finto';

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
 *  ⑥ la rotta risponde con i messaggi in parole semplici, senza codici.
 *
 * I TETTI (10 al mese gratis, 20 abbonato, 10 al giorno in tutto), i due clic davvero insieme e «il conto non scende»
 * li tiene il database, e si provano sul database vero: tests/sql/rls/il-sito-dal-pulsante-tiene-il-conto.test.sql e
 * il-sito-dal-pulsante-due-clic-insieme.test.sql. Qui la funzione del database è una finta che ne copia le risposte:
 * serve a provare cosa fa il CODICE con ogni risposta, non a provare i tetti.
 */

const NEGOZIO = '0de1905e-7000-4000-8000-0000000000aa';
const SDG_ID = '11111111-1111-1111-1111-5d9000000001';

const stato = vi.hoisted(() => ({
  db: null as unknown as DbFinto,
  utente: '',
  archiviata: false as boolean | null,
  risposta: null as null | { data: unknown; error: unknown },
  usati: 0,
  oggi: 0,
  chiamate: [] as { nome: string; a: Record<string, unknown> }[],
  avviati: [] as { lavoro: string; venditore: string; nome: string; prima: Record<string, unknown>; job: Record<string, unknown> }[],
  esitoAvvio: { ok: true } as { ok: boolean; errore?: string },
  lavori: {} as Record<string, unknown>,
}));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/env', () => ({ env: { appUrl: () => 'https://www.mycity-marketplace.com' } }));
vi.mock('@/lib/agenti/n8n', () => ({
  adCollegato: () => true,
  avviaLavoro: vi.fn(async (lavoro: string, venditore: string, nome: string, prima: Record<string, unknown>, job: Record<string, unknown>) => {
    stato.avviati.push({ lavoro, venditore, nome, prima, job });
    return stato.esitoAvvio;
  }),
  leggiLavoro: vi.fn(async (lavoro: string) => stato.lavori[lavoro] ?? { stato: 'in_corso' }),
}));
vi.mock('@/lib/api/middleware', () => ({
  withSellerAuthRateLimit: (_o: unknown, h: (ctx: { user: { id: string }; req: Request }) => unknown) => (req: Request) => h({ user: { id: stato.utente }, req }),
}));

type Riga = Record<string, unknown>;
/** La finta di `chiedi_sito_dal_pulsante` e delle sue sorelle: le stesse risposte della 999zt. */
const rpc = vi.fn(async (nome: string, a: Record<string, unknown>) => {
  stato.chiamate.push({ nome, a });
  const righe = (stato.db.tabelle.siti_dal_pulsante ??= []) as Riga[];
  const conto = (abbonato: unknown) => ({ usati: stato.usati, tetto: abbonato ? 20 : 10, oggi: stato.oggi, tetto_giorno: 10 });
  if (nome === 'attivita_archiviata') return { data: stato.archiviata, error: null };
  if (nome === 'conto_sito_dal_pulsante') return { data: conto(a.p_abbonato), error: null };
  if (nome === 'chiedi_sito_dal_pulsante') {
    if (stato.risposta) return stato.risposta;
    let r = righe.find((x) => x.seller_id === a.p_seller);
    if (r?.sito_stato === 'in_corso') return { data: { ...conto(a.p_abbonato), esito: 'in_corso' }, error: null };
    if (!r) { r = { seller_id: a.p_seller, sito: null, sito_il: null }; righe.push(r); }
    // Come la 999zt: il nome nuovo aspetta in `nome_richiesto`; quello del sito online cambia solo se online non c'è niente.
    Object.assign(r, { nome_attivita: r.sito ? r.nome_attivita : a.p_nome, nome_richiesto: a.p_nome, fascia: a.p_fascia, sito_stato: 'in_corso', lavoro_sito: a.p_lavoro, sito_errore: null, aggiornato_il: new Date().toISOString() });
    stato.usati += 1; stato.oggi += 1;
    return { data: { ...conto(a.p_abbonato), esito: 'presa' }, error: null };
  }
  if (nome === 'sito_dal_pulsante_non_partito') {
    const r = righe.find((x) => x.lavoro_sito === a.p_lavoro && x.sito_stato === 'in_corso');
    if (!r) return { data: false, error: null };
    Object.assign(r, { sito_stato: 'da_collegare', lavoro_sito: null, sito_errore: a.p_motivo, nome_richiesto: null });
    stato.usati -= 1; stato.oggi -= 1;
    return { data: true, error: null };
  }
  return { data: null, error: { message: `funzione ${nome} non prevista` } };
});
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => ({ ...supabaseFinto(stato.db), rpc }) }));

const { generaIlSito, statoPerIlNegozio, VENDITORE_DEL_PULSANTE, COMPITO_SITO_DAL_PULSANTE, MESSAGGI } = await import('@/lib/agenzia/sito-dal-pulsante');
const { fraseDelConto, testoDelPulsante, ogniQuantoRicontrollare } = await import('@/lib/agenzia/sito-dal-pulsante-pagina');
const { VENDITORE_DEI_PIANI } = await import('@/lib/agenzia/piano-completo-ad');
const { STANDARD } = await import('@/lib/agenzia/sito-finito/standard');
const rotta = await import('@/app/api/seller/sito-generato/route');

// I dati del titolare stanno nel profilo insieme a quelli del negozio: la finta li restituisce TUTTI a chi legge
// (non guarda le colonne chieste), così la prova vede cosa il codice lascia passare, non cosa chiede.
const PRIVATI = ['Mario', 'Rossi', 'RSSMRA80A01G535X', 'IT01234567890', 'forno@pec.it', '0523 111222', '333 1234567', 'titolare@esempio.it', 'Via Privata 9'];
function preparaDb() {
  const db = nuovoDb();
  db.tabelle.profiles = [{
    id: NEGOZIO, role: 'seller', store_name: 'Forno di Prova', approval_status: 'approved', is_approved: true,
    business_type: 'forno', business_type_detail: 'Forno e panetteria', store_address: 'Via Roma 1, Piacenza', city: 'Piacenza',
    store_description: 'Pane ogni mattina dal forno a legna. Per ordinare chiamate il 333 1234567 o scrivete a titolare@esempio.it.',
    store_phone: '0523 111222', full_name: 'Mario Rossi', legal_first_name: 'Mario', legal_last_name: 'Rossi', business_vat_number: 'IT01234567890',
    business_pec: 'forno@pec.it', business_legal_name: 'Mario Rossi', business_address: 'Via Privata 9', fiscal_code: 'RSSMRA80A01G535X', visibile_senza_abbonamento: false,
  }];
  db.tabelle.products = [
    { seller_id: NEGOZIO, name: 'Pane di grano duro', status: 'available' },
    { seller_id: NEGOZIO, name: 'Focaccia 3,50 €', status: 'available' },
    { seller_id: NEGOZIO, name: 'Torta vecchia', status: 'archived' },
  ];
  db.tabelle.abbonamenti_servizi = [];
  db.tabelle.schede_clienti = [];
  db.tabelle.ordini_sdg = [];
  db.tabelle.siti_dal_pulsante = [];
  return db;
}

beforeEach(() => {
  stato.db = preparaDb();
  stato.utente = NEGOZIO;
  stato.archiviata = false;
  stato.risposta = null;
  stato.usati = 0;
  stato.oggi = 0;
  stato.chiamate = [];
  stato.avviati = [];
  stato.esitoAvvio = { ok: true };
  stato.lavori = {};
});

const riga = () => (stato.db.tabelle.siti_dal_pulsante as Riga[]).find((r) => r.seller_id === NEGOZIO);
const chiamate = (nome: string) => stato.chiamate.filter((c) => c.nome === nome);

/** Una risposta dell'AD che regge tutti i controlli, nella forma dello standard. */
const sitoBuono = (piu: Record<string, unknown> = {}) => ({
  sottotitolo: 'Forno a legna in Via Roma',
  contenuto: {
    occhiello: 'pane · focacce · dolci', titolo: 'Il forno a legna di Via Roma', sottotitolo: 'Pane caldo ogni mattina, a due passi dal centro.',
    momenti_titolo: 'La giornata del forno', momenti_intro: 'Dal primo pane all’ultima focaccia.',
    momenti: [
      { titolo: 'Il mattino', testo: 'Il pane esce dal forno ancora caldo.', disegno: 'pane' },
      { titolo: 'Il pranzo', testo: 'Una focaccia per la pausa.', disegno: 'panino' },
      { titolo: 'La merenda', testo: 'Qualcosa di dolce per il pomeriggio.', disegno: 'torta' },
    ],
    perche: [{ titolo: 'Il forno a legna', testo: 'Il pane ha il profumo di una volta.' }],
    locale: { titolo: 'Il forno', paragrafi: ['Un forno di quartiere, semplice e accogliente.'] },
    offerta: [{ categoria: 'Pane', descrizione: 'Il pane di ogni giorno.', voci: ['Pane di grano duro'], disegno: 'pane' }],
    citta: { titolo: 'Via Roma', paragrafi: ['Una via del centro di Piacenza.'], vicino: ['Piazza Cavalli'] },
    come_arrivare: 'Siamo in Via Roma, in centro.', novita: null, domande: [], palette: 'crema',
    ...piu,
  },
  da_confermare: [{ voce: 'Orari', perche: 'non li abbiamo' }], fonti: [], note: [],
});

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
    expect(String(rimessa[0].a.p_motivo)).toContain('n8n non risponde');
    expect(riga()).toMatchObject({ sito_stato: 'da_collegare', lavoro_sito: null });

    const s = await statoPerIlNegozio(NEGOZIO);
    expect(s?.stato).toBe('da_collegare');
    expect(s?.motivo).toContain('Non hai consumato nessun tentativo');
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
      expect(s?.motivo).toMatch(/un prezzo, un telefono o un orario/);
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

  it('dopo 45 minuti senza risposta la corsa va in errore, così il negozio può riprovare', async () => {
    inCorsoColPrimo();
    (stato.db.tabelle.siti_dal_pulsante as Riga[])[0].aggiornato_il = new Date(Date.now() - 46 * 60_000).toISOString();
    const s = await statoPerIlNegozio(NEGOZIO);
    expect(riga()?.sito_stato).toBe('errore');
    expect(s?.motivo).toBe('L’AD non ha finito in tempo.');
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
    rpc.mockImplementationOnce(async () => ({ data: null, error: { message: 'guasto' } }));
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

  it('i tetti detti dal database arrivano al negozio in parole semplici, e nessun lavoro parte', async () => {
    stato.risposta = { data: { esito: 'tetto_mese', usati: 10, tetto: 10, oggi: 3, tetto_giorno: 10 }, error: null };
    let r = await chiama('POST');
    expect(r.status).toBe(409);
    expect(r.corpo.error?.message).toBe(MESSAGGI.tettoMese(10, false));
    stato.risposta = { data: { esito: 'tetto_giorno', usati: 2, tetto: 10, oggi: 10, tetto_giorno: 10 }, error: null };
    r = await chiama('POST');
    expect(r.status).toBe(409);
    expect(r.corpo.error?.message).toBe('Oggi i siti sono finiti: riprova domani.');
    expect(stato.avviati).toHaveLength(0);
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
    expect(fraseDelConto({ conto: { usati: 1, tetto: 10, rimasti: 9, oggiCePosto: true }, online: true, abbonato: false })).toBe('Puoi rifarlo ancora 9 volte questo mese.');
    expect(fraseDelConto({ conto: { usati: 19, tetto: 20, rimasti: 1, oggiCePosto: true }, online: true, abbonato: true })).toBe('Puoi rifarlo ancora 1 volta questo mese.');
    expect(fraseDelConto({ conto: { usati: 0, tetto: 10, rimasti: 10, oggiCePosto: true }, online: false, abbonato: false })).toBe('Puoi generarlo ancora 10 volte questo mese.');
    expect(fraseDelConto({ conto: { usati: 10, tetto: 10, rimasti: 0, oggiCePosto: true }, online: true, abbonato: false })).toMatch(/^Questo mese hai già fatto il sito 10 volte, il massimo della versione gratis/);
    expect(fraseDelConto({ conto: null, online: false, abbonato: false })).toBeNull();
    expect(testoDelPulsante({ stato: 'nessuno', online: false, motivo: null })).toBe('Genera il mio sito');
    expect(testoDelPulsante({ stato: 'pronto', online: true, motivo: null })).toBe('Rifai il sito');
    expect(testoDelPulsante({ stato: 'errore', online: true, motivo: 'L’AD non ha finito in tempo.' })).toBe('Riprova');
    expect(ogniQuantoRicontrollare({ stato: 'in_corso' })).toBe(21_000);
    expect(ogniQuantoRicontrollare({ stato: 'pronto' })).toBe(false);
    expect(ogniQuantoRicontrollare(null)).toBe(false);
    // Niente sigle né codici in quello che legge il negozio.
    const testi = Object.values(MESSAGGI as Record<string, unknown>).filter((x): x is string => typeof x === 'string');
    for (const m of [...testi, MESSAGGI.tettoMese(20, true)]) {
      expect(m, m).not.toMatch(/n8n|AR-|\bSDG\b.*\d|[0-9a-f]{8}-[0-9a-f]{4}|business|premium|999z/i);
    }
  });
});
