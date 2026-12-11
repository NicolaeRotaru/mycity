import { vi } from 'vitest';
import { nuovoDb, supabaseFinto, type DbFinto } from './_supabase-finto';

/**
 * IL DATABASE FINTO DEL SITO DAL PULSANTE (999zt) — condiviso dalle prove del pulsante:
 * tests/unit/agenzia/il-sito-dal-pulsante-del-negozio.test.ts e il-sito-dal-pulsante-dal-vero.test.ts.
 * Una copia sola della finta della funzione del database: due copie invecchierebbero ognuna per conto suo.
 * Le risposte copiano la 999zt; i tetti veri si provano sul database vero (tests/sql/rls/il-sito-dal-pulsante-*).
 */

export const NEGOZIO = '0de1905e-7000-4000-8000-0000000000aa';
export type Riga = Record<string, unknown>;

/** Quello che le prove leggono e cambiano. Ogni file lo crea con vi.hoisted e lo passa qui. */
export type StatoFinto = {
  db: DbFinto;
  utente: string;
  archiviata: boolean | null;
  risposta: null | { data: unknown; error: unknown };
  usati: number;
  oggi: number;
  /** Le pressioni del negozio oggi, restituite comprese (Nicola, 10/12 alle 13:14). Vuoto vale 0. */
  oggiNegozio?: number;
  chiamate: { nome: string; a: Record<string, unknown> }[];
  /** Quante volte una funzione del database risponde con un errore prima di funzionare (vuoto: mai). */
  guasti?: Record<string, number>;
};

/** La finta di `chiedi_sito_dal_pulsante` e delle sue sorelle: le stesse risposte della 999zt. */
export function rpcFinta(stato: StatoFinto) {
  return vi.fn(async (nome: string, a: Record<string, unknown>) => {
  stato.chiamate.push({ nome, a });
  if (stato.guasti?.[nome]) {
    stato.guasti[nome] -= 1;
    return { data: null, error: { message: `guasto finto di ${nome}` } };
  }
  const righe = (stato.db.tabelle.siti_dal_pulsante ??= []) as Riga[];
  const conto = (abbonato: unknown) => ({ usati: stato.usati, tetto: abbonato ? null : 10, oggi: stato.oggi, tetto_giorno: 10, oggi_negozio: stato.oggiNegozio ?? 0, tetto_negozio_giorno: 3 });
  // `null` = non si sa: la domanda al database cade.
  if (nome === 'attivita_archiviata') return stato.archiviata === null ? { data: null, error: { message: 'guasto' } } : { data: stato.archiviata, error: null };
  if (nome === 'conto_sito_dal_pulsante') return { data: conto(a.p_abbonato), error: null };
  if (nome === 'chiedi_sito_dal_pulsante') {
    if (stato.risposta) return stato.risposta;
    let r = righe.find((x) => x.seller_id === a.p_seller);
    if (r?.sito_stato === 'in_corso') return { data: { ...conto(a.p_abbonato), esito: 'in_corso' }, error: null };
    if (!r) { r = { seller_id: a.p_seller, sito: null, sito_il: null }; righe.push(r); }
    // Come la 999zt: il nome nuovo aspetta in `nome_richiesto`; quello del sito online cambia solo se online non c'è niente.
    Object.assign(r, { nome_attivita: r.sito ? r.nome_attivita : a.p_nome, nome_richiesto: a.p_nome, fascia: a.p_fascia, sito_stato: 'in_corso', lavoro_sito: a.p_lavoro, sito_errore: null, aggiornato_il: new Date().toISOString() });
    stato.usati += 1; stato.oggi += 1; stato.oggiNegozio = (stato.oggiNegozio ?? 0) + 1;
    return { data: { ...conto(a.p_abbonato), esito: 'presa' }, error: null };
  }
  if (nome === 'sito_dal_pulsante_non_partito') {
    const r = righe.find((x) => x.lavoro_sito === a.p_lavoro && x.sito_stato === 'in_corso');
    if (!r) return { data: false, error: null };
    Object.assign(r, { sito_stato: 'da_collegare', lavoro_sito: null, sito_errore: a.p_motivo, nome_richiesto: null });
    // Come la 999zt: rimessa subito non conta nel mese, nel giorno di tutti, né nei 3 del negozio.
    stato.usati -= 1; stato.oggi -= 1; stato.oggiNegozio = (stato.oggiNegozio ?? 0) - 1;
    return { data: true, error: null };
  }
  // Come la 999zt (regola del 10/12 alle 11:57): la corsa finita senza sito restituisce la pressione del mese, il
  // posto del giorno resta usato, e nei 3 del negozio conta. Solo una corsa ancora in corso: la seconda chiusura risponde false.
  if (nome === 'sito_dal_pulsante_senza_sito') {
    const r = righe.find((x) => x.lavoro_sito === a.p_lavoro && x.sito_stato === 'in_corso');
    if (!r) return { data: false, error: null };
    Object.assign(r, { sito_stato: 'errore', sito_errore: a.p_motivo, nome_richiesto: null });
    stato.usati -= 1;
    return { data: true, error: null };
  }
  return { data: null, error: { message: `funzione ${nome} non prevista` } };
  });
}

/**
 * Il client «admin» finto: le tabelle di `_supabase-finto`, la finta delle funzioni, e `single()` (lo usa il
 * middleware VERO per leggere il profilo: senza riga risponde PGRST116, come PostgREST).
 */
export function adminFinto(stato: StatoFinto) {
  const base = supabaseFinto(stato.db) as unknown as { from: (t: string) => Record<string, unknown> } & Record<string, unknown>;
  return {
    ...base,
    rpc: rpcFinta(stato),
    from: (t: string) => {
      const q = base.from(t) as Record<string, unknown> & { maybeSingle: () => Promise<{ data: unknown; error: unknown }> };
      q.single = async () => {
        const r = await q.maybeSingle();
        if (r.error) return r;
        return r.data ? r : { data: null, error: { code: 'PGRST116', message: 'nessuna riga' } };
      };
      return q;
    },
  };
}

// I dati del titolare stanno nel profilo insieme a quelli del negozio: la finta li restituisce TUTTI a chi legge
// (non guarda le colonne chieste), così la prova vede cosa il codice lascia passare, non cosa chiede.
export const PRIVATI = ['Mario', 'Rossi', 'RSSMRA80A01G535X', 'IT01234567890', 'forno@pec.it', '0523 111222', '333 1234567', 'titolare@esempio.it', 'Via Privata 9'];
export function preparaDb(): DbFinto {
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

/** Una risposta dell'AD che regge tutti i controlli, nella forma dello standard. */
export const sitoBuono = (piu: Record<string, unknown> = {}) => ({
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
