import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getAdminSupabase } from '@/lib/supabase/server';
import { logger } from '@/lib/logger';
import { env } from '@/lib/env';
import { adCollegato, avviaLavoro, leggiLavoro, type Lavoro } from '@/lib/agenti/n8n';
import { FLUSSO } from '@/lib/agenti/compito';
import { tabellaNonAncoraCreata } from '@/lib/digitalizzazione/tabella-mancante';
import type { Abbonamento } from './preventivo';
import { abbonamentoIncluso } from './abbonamento-di-sdg';
import { lavoroConsegnatoDi } from './lavoro-consegnato/registro';
import { leggiServiziScelti, servizioScelto } from './servizi-scelti';
import { TETTI_FLUSSO_14 } from './piano-completo-ad';
import { ATTESA_MASSIMA_PEZZO_MS } from './pezzi-dell-ordine';
import { COMPITO_SITO, SCHEMA_SITO, datiPerIlSito, sitoDallaRisposta, taglia, type BozzaSitoOrdine } from './sito-dell-ordine-ad';
import { STANDARD } from './sito-finito/standard';
import { percorsoDelSito } from './sito-finito/indirizzo';
import { haLePagine } from './sito-del-pulsante-conta';
import { datiPubbliciDiUnNegozio } from './bozze-in-attesa';
import { FRASI, MOTIVI, OGGI_FINITO, fraseTettoMese, fraseTettoNegozio, motivoPerIlNegozio, tettoDelMese, type StatoDellaRichiesta, type StatoPerIlNegozio } from './sito-dal-pulsante-pagina';

/**
 * IL SITO DAL PULSANTE DEL NEGOZIO — 09/12/2026 (migrazione 999zt). SOLO LATO SERVER.
 *
 * Nicola, 9/12 verso le 23:10: «se il venditore preme il pulsante genera sito web, l'informazione passa prima da
 * n8n che attiva AD e poi AD genera il sito e lo mette nella [pagina «Sito web»] del venditore». Scelte firmate
 * alle 23:15: 10 volte al mese con la versione gratis; con l'abbonamento, dal 10/12/2026, nessun tetto del mese
 * (Nicola: «tieni 10 modifiche al mese gratis e nell'abbonamento invece sono illimitate»; prima erano 20); 10 siti
 * al giorno in tutto; il sito
 * va online subito, senza anteprima da approvare (la regola del 28/11 per i siti dei clienti). Il 10/12 alle 13:14:
 * ogni negozio preme al massimo 3 volte al giorno, contando anche le pressioni restituite.
 *
 * È la strada del sito dell'ordine di SDG (lib/agenzia/pezzi-dell-ordine.ts), per chi un ordine non ce l'ha:
 *  · il lavoro va al flusso n8n 14 così com'è, che lo passa a «90 · Chiedi all'AD» (l'AD sul piano Max, nessuna
 *    API a pagamento), con un venditore di sistema suo (`VENDITORE_DEL_PULSANTE`) che si ricontrolla alla lettura;
 *  · la corsa si prende nel database, con i tetti, in una transazione sola (`chiedi_sito_dal_pulsante`): due clic
 *    insieme fanno una corsa sola, e due negozi sull'ultimo posto del giorno non passano tutti e due;
 *  · la risposta dell'AD passa dagli stessi controlli del sito dell'ordine (`sitoDallaRisposta`: niente prezzi,
 *    telefoni, orari, nomi di persona, dati di Google). Se va storta, il sito di prima resta online;
 *  · quando il nuovo è pronto, quello di prima va in archivio da solo (grilletto della 999zt): non si cancella.
 * Le funzioni qui NON LANCIANO MAI: rispondono con un esito, e il motivo in parole semplici per il negozio.
 *
 * In questa prima versione il pulsante è solo per chi non ha già il sito dal suo ordine di SDG (o dal lavoro
 * consegnato a mano): per loro il sito lo fa l'ordine, e nella pagina «Sito web» vedono quello.
 */

/** Il venditore di sistema dei lavori del pulsante: il flusso 14 vuole un'email, e alla lettura si ricontrolla. */
export const VENDITORE_DEL_PULSANTE = 'sito.pulsante@mycity-system.local';

/**
 * La fascia del sito: la versione gratis fa il sito del Business, l'abbonamento quello del Premium. Le pagine le
 * decide lo standard (`STANDARD`, sito-finito/standard.ts): 5 nel Business e 7 nel Premium, come nel listino
 * («fino a 5» e «fino a 7»: le pagine facoltative ci sono solo se hanno qualcosa di vero da dire).
 */
export const fasciaDelPulsante = (abbonato: boolean): Abbonamento => (abbonato ? 'premium' : 'business');
export const paginePerFascia = (fascia: Abbonamento) => STANDARD[fascia].length;

/** Il compito di sempre, più quello che cambia quando a chiedere è il negozio e non un ordine di SDG. */
export const COMPITO_SITO_DAL_PULSANTE = `${COMPITO_SITO}

QUESTA VOLTA il lavoro non arriva da un abbonamento confermato con SDG: il negozio ha premuto «Genera il mio sito» nella sua pagina di MyCity, e il sito va online appena lo scrivi. Non c'è un agente, quindi «nota_dell_agente» e «dalla_scheda_del_venditore» sono vuote. Quello che sai del negozio sta in «dati.dalla_vetrina»: la descrizione che il negozio ha scritto, i nomi dei suoi prodotti (senza prezzi), i prodotti tipici, i campi della scheda di MyCity con stato e fonte, i punti di forza. Sono dati che il negozio mostra già in pubblico: usali come fonte, con le stesse regole di sopra. Se una descrizione contiene «[telefono]» o «[email]», lì c'era un contatto che non ti diamo: non nominarlo. In «da_confermare» metti le cose da chiedere al negozio. «dati.lavoro_id» è solo il codice di questa richiesta: non scriverlo nel sito.

IL SITO È FINITO, MAI UNA BOZZA: chi lo apre domani deve trovare un sito vero, non un modello da completare.

PRIMA DI SCRIVERE, RAGIONA su questo negozio e solo su questo: chi entra (il quartiere, chi passa, chi viene apposta), cosa compra di solito (guarda i suoi prodotti) e perché dovrebbe scegliere lui e non un altro. Scrivi il ragionamento in «note», al massimo 4 righe brevi, con le stesse regole di sopra: è per il team, il sito non lo mostra mai.

OGNI SEZIONE PARLA DI QUESTO NEGOZIO: momenti, perché venire, il locale, cosa offriamo e in città nascono dal ragionamento e dai suoi dati. Una frase che andrebbe bene per qualunque negozio dello stesso tipo («qualità e cortesia», «un ambiente accogliente») va riscritta con una cosa sua: un prodotto, la via, il tipo di cliente.

I NOMI DEI PRODOTTI, nelle «voci» e nei testi, si scrivono come li direbbe un cliente al banco: niente grammi, litri, formati, codici, percentuali, marche ripetute o parole da etichetta. Per esempio «Berchtesgadener Land kefir biologico 400g parzialmente scremato» diventa «Kefir biologico». Solo prodotti che sono nei dati: non inventarne, non aggiungerne di simili.`;

export type StatoSito = StatoDellaRichiesta;
export type { StatoPerIlNegozio };

/**
 * La riga della 999zt, come la legge il server. `nome_attivita` è il nome del sito ONLINE (fa il suo indirizzo);
 * `nome_richiesto` quello mandato all'AD con la corsa in corso, che passa al sito solo col sito nuovo.
 */
export type RigaSitoDalPulsante = {
  seller_id: string;
  nome_attivita: string;
  nome_richiesto: string | null;
  fascia: Abbonamento;
  sito: BozzaSitoOrdine | null;
  sito_stato: StatoSito;
  lavoro_sito: string | null;
  sito_errore: string | null;
  sito_il: string | null;
  aggiornato_il: string;
};
export const COLONNE_SITO_DAL_PULSANTE = 'seller_id, nome_attivita, nome_richiesto, fascia, sito, sito_stato, lavoro_sito, sito_errore, sito_il, aggiornato_il';

/**
 * Il conto del database: le richieste partite nel mese del negozio, quelle del giorno di tutti e quelle del negozio
 * oggi (restituite comprese), coi tetti.
 */
export type Conto = { usati: number; tetto: number | null; oggi: number; tetto_giorno: number; oggi_negozio: number; tetto_negozio_giorno: number };


export type EsitoGenera =
  | { esito: 'partito' | 'gia_in_corso'; stato: StatoPerIlNegozio }
  | { esito: 'tetto_mese' | 'tetto_negozio_giorno' | 'tetto_giorno' | 'non_partito'; messaggio: string }
  | { esito: 'escluso' | 'spento' | 'guasto'; messaggio: string };

/** Le frasi fisse stanno in sito-dal-pulsante-pagina.ts (`FRASI`): il riquadro le riconosce. */
export const MESSAGGI = {
  spento: FRASI.spento,
  guasto: FRASI.guasto,
  abbonamentoNonLetto: FRASI.abbonamentoNonLetto,
  tettoGiorno: OGGI_FINITO,
  tettoNegozio: fraseTettoNegozio,
  tettoMese: fraseTettoMese,
  // La stessa frase che la pagina rilegge in `sito_errore`: il riquadro la mostra una volta sola.
  nonPartito: MOTIVI.nonPartito,
  nonApprovato: FRASI.nonApprovato,
  negozioFermo: FRASI.negozioFermo,
  dallOrdine: FRASI.dallOrdine,
  senzaNome: FRASI.senzaNome,
  soloNegozi: FRASI.soloNegozi,
} as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const comeId = (v: string) => (typeof v === 'string' ? v.trim().toLowerCase() : '');

/** Gli stati di un abbonamento dei servizi che fanno «abbonato»: attivo, o col pagamento in ritardo. */
const STATI_DA_ABBONATO = ['active', 'past_due'];

/**
 * Abbonato vuol dire: SDG (Premium incluso), o un abbonamento dei servizi attivo o col pagamento in ritardo.
 *
 * Decimo collaudo (B M-2): `null` se la lettura cade. Non vuol dire né gratis né abbonato: chi la usa non sceglie il
 * tetto e non fa partire niente. Prima valeva «gratis», e un abbonato al dodicesimo sito del mese si sentiva dire «il
 * massimo della versione gratis è 10», col pulsante fermo.
 * Decimo collaudo (A D2): si chiedono solo le righe attive o in ritardo. Prima erano 20 righe qualsiasi, senza ordine:
 * con più di 20 abbonamenti chiusi quello attivo poteva restare fuori.
 */
export async function negozioAbbonato(admin: SupabaseClient, sellerId: string): Promise<boolean | null> {
  if (abbonamentoIncluso(sellerId)) return true;
  // `*`: regge anche prima della migrazione 999.
  const r = await admin.from('abbonamenti_servizi').select('*').eq('seller_id', sellerId).in('stato', STATI_DA_ABBONATO).limit(1);
  if (r.error) {
    logger.warn('[sito-dal-pulsante] abbonamento non letto: nessun tetto scelto, nessuna corsa', { sellerId, message: r.error.message });
    return null;
  }
  return ((r.data ?? []) as unknown[]).length > 0;
}

/** Il negozio ha già il sito dal suo ordine di SDG (o dal lavoro consegnato a mano)? */
async function sitoDallOrdine(admin: SupabaseClient, sellerId: string): Promise<'si' | 'no' | 'guasto'> {
  if (lavoroConsegnatoDi(sellerId)?.sito) return 'si';
  const r = await admin.from('ordini_sdg').select('seller_id, dati_attivita').eq('seller_id', sellerId).maybeSingle();
  if (r.error) return tabellaNonAncoraCreata(r.error) ? 'no' : 'guasto';
  if (!r.data) return 'no';
  // Come la pagina (`parteDellOrdine`): l'ordine porta il sito se il sito è fra i servizi scelti (tutti, se la scelta non c'è).
  const servizi = leggiServiziScelti((r.data as { dati_attivita?: { servizi?: unknown } | null }).dati_attivita?.servizi, null).servizi;
  return servizioScelto(servizi, 'sito_web') ? 'si' : 'no';
}

export type Permesso = { esito: 'ok'; nome: string; abbonato: boolean } | { esito: 'escluso' | 'guasto'; messaggio: string };

/**
 * Chi può premere: un negozio vero, non sospeso, non respinto, non archiviato, col nome, senza il sito dall'ordine.
 * Se una domanda non riesce si risponde «non adesso»: far partire un sito che non si doveva costa una corsa dell'AD.
 */
export async function puoPremere(admin: SupabaseClient, sellerId: string): Promise<Permesso> {
  const p = await admin.from('profiles').select('id, role, store_name, approval_status').eq('id', sellerId).maybeSingle();
  if (p.error) return { esito: 'guasto', messaggio: MESSAGGI.guasto };
  const prof = p.data as { id: string; role: string | null; store_name: string | null; approval_status: string | null } | null;
  if (!prof || comeId(prof.id) !== sellerId || prof.role !== 'seller') return { esito: 'escluso', messaggio: MESSAGGI.soloNegozi };
  if (prof.approval_status === 'suspended' || prof.approval_status === 'rejected') return { esito: 'escluso', messaggio: MESSAGGI.negozioFermo };
  try {
    const a = await admin.rpc('attivita_archiviata', { p_id: sellerId });
    // Sesto collaudo (B-m3): la funzione che non c'è (PGRST202, la 999zi non applicata) vuol dire «non archiviata»,
    // come per le altre porte del sito (sito-finito/leggi.ts, preventivo-col-codice.ts). Prima la pagina diceva
    // «non riesco a leggere il tuo sito» per sempre. Ogni altro errore resta «non adesso».
    if (a.error && (a.error as { code?: string }).code !== 'PGRST202') return { esito: 'guasto', messaggio: MESSAGGI.guasto };
    if (a.data === true) return { esito: 'escluso', messaggio: MESSAGGI.negozioFermo };
  } catch {
    return { esito: 'guasto', messaggio: MESSAGGI.guasto };
  }
  const ordine = await sitoDallOrdine(admin, sellerId);
  if (ordine === 'guasto') return { esito: 'guasto', messaggio: MESSAGGI.guasto };
  if (ordine === 'si') return { esito: 'escluso', messaggio: MESSAGGI.dallOrdine };
  // `taglia`, non `slice`: un'emoji tagliata a metà nel nome farebbe rifiutare la richiesta dal database (quinto collaudo).
  const nome = taglia((prof.store_name ?? '').replace(/\s+/g, ' ').trim(), 120).trim();
  if (!nome) return { esito: 'escluso', messaggio: MESSAGGI.senzaNome };
  const abbonato = await negozioAbbonato(admin, sellerId);
  // Decimo collaudo (B M-2): senza l'abbonamento letto non si sceglie la versione, e la corsa non parte.
  if (abbonato === null) return { esito: 'guasto', messaggio: MESSAGGI.abbonamentoNonLetto };
  return { esito: 'ok', nome, abbonato };
}

/**
 * Guarda se la corsa «in corso» è tornata: se è pronta e regge i controlli va online; se l'AD ha sbagliato, ha
 * scritto un prezzo o un dato inventato, o non risponde da 45 minuti, la riga lo dice e il sito di prima resta.
 * Restituisce la riga aggiornata. Non lancia mai.
 *
 * Regola del 10/12 alle 11:57 (Nicola): una pressione conta solo se il sito arriva. Ogni fine senza sito passa
 * dalla funzione del database `sito_dal_pulsante_senza_sito`, che nella stessa transazione chiude la corsa e
 * restituisce la pressione del mese (il posto dei 10 al giorno resta usato). Chiudere due volte (la pagina e il
 * lavoro a orario insieme) restituisce una volta sola. I 45 minuti valgono qualunque sia il motivo: n8n che non ha
 * mai ricevuto il lavoro, la rete, l'AD.
 *
 * Quinto collaudo (G1): un sito pronto che il database rifiuta di salvare (un'emoji tagliata a metà, un carattere
 * NUL: jsonb risponde 22P02 o 22P05) faceva tornare la riga prima del controllo dei 45 minuti, e la corsa restava
 * in corso per sempre, col mese consumato. Adesso i 45 minuti valgono anche lì, e anche se la lettura lancia: la
 * corsa si chiude senza sito. I testi li pulisce già `sitoDallaRisposta` (sito-dell-ordine-ad.ts); questa è la
 * rete sotto, per un rifiuto che oggi non sappiamo prevedere.
 */
export async function aggiornaIlSitoDelPulsante(admin: SupabaseClient, riga: RigaSitoDalPulsante, adesso = Date.now()): Promise<RigaSitoDalPulsante> {
  const lavoro = riga.lavoro_sito;
  if (riga.sito_stato !== 'in_corso' || !lavoro) return riga;
  // 11/12/2026 — La corsa può essere un ritocco di un pezzo solo (migrazione 999zu): lo chiude la sua strada, con gli
  // stessi controlli e lo stesso archivio. L'import è pigro perché il ritocco usa questo file (niente giro fra i due).
  try {
    const { ritoccoDellaCorsa, aggiornaIlRitocco } = await import('./ritocco-del-sito');
    const ritocco = await ritoccoDellaCorsa(admin, lavoro);
    if (ritocco) return await aggiornaIlRitocco(admin, riga, ritocco, adesso);
  } catch (e) {
    // Non si sa se è un ritocco: si riprova al controllo dopo. Dopo 45 minuti la corsa si chiude come sempre, senza
    // sito e con la pressione restituita (una risposta di un ritocco non regge i controlli di un sito intero).
    logger.warn('[sito-dal-pulsante] ritocco non letto: si riprova al prossimo controllo', { sellerId: riga.seller_id, errore: String(e) });
    if (adesso - Date.parse(riga.aggiornato_il) <= ATTESA_MASSIMA_PEZZO_MS) return riga;
  }
  /** La riga com'è nel database; se non si legge, `seNonSiLegge`. Non lancia. */
  const rileggi = async (seNonSiLegge: RigaSitoDalPulsante = riga) => {
    try {
      const ora = await admin.from('siti_dal_pulsante').select(COLONNE_SITO_DAL_PULSANTE).eq('seller_id', riga.seller_id).maybeSingle();
      return !ora.error && ora.data ? (ora.data as unknown as RigaSitoDalPulsante) : seNonSiLegge;
    } catch {
      return seNonSiLegge;
    }
  };
  // I 45 minuti si contano da quando la corsa è partita; il sito che arriva dopo, se si salva, vale lo stesso.
  const scaduta = adesso - Date.parse(riga.aggiornato_il) > ATTESA_MASSIMA_PEZZO_MS;
  /** Chiude senza sito nel database, che restituisce la pressione del mese; la riga vera la dice la rilettura. */
  const chiudiSenzaSito = async (motivo: string) => {
    const chiusa = await admin.rpc('sito_dal_pulsante_senza_sito', { p_lavoro: lavoro, p_motivo: motivo });
    if (chiusa.error) {
      logger.warn('[sito-dal-pulsante] corsa senza sito non chiusa: si riprova al prossimo controllo', { sellerId: riga.seller_id, message: chiusa.error.message });
      return riga;
    }
    // Chiusa adesso o da un altro un attimo prima: in tutti e due i casi la riga vera la dice il database. Se la
    // rilettura non riesce e l'ha chiusa questa chiamata (`true`), si sa com'è: in errore col motivo, come la fa
    // `sito_dal_pulsante_senza_sito`. Così la pagina non mostra «in preparazione» una corsa già chiusa.
    return await rileggi(chiusa.data === true ? { ...riga, sito_stato: 'errore', sito_errore: motivo, nome_richiesto: null } : riga);
  };
  try {
    const r = await leggiLavoro(lavoro);
    // Il nome con cui il lavoro è partito: il sito nuovo si controlla con quello, e lo porta online.
    const nomeNuovo = riga.nome_richiesto?.trim() || riga.nome_attivita;
    // In `sito_errore` va il motivo in parole semplici (MOTIVI); quello tecnico va solo nel log.
    let senzaSito: string | null = null;
    if (r.stato === 'pronta' && r.venditore === VENDITORE_DEL_PULSANTE) {
      const esito = sitoDallaRisposta(r.risultato, riga.fascia, nomeNuovo);
      // Settimo collaudo (A-m1): il codice della corsa (`dati.lavoro_id`) è solo nostro. Se l'AD lo copia nel sito, il
      // sito si scarta e la pressione torna al negozio, come per ogni sito che non regge i controlli. Toglierlo e
      // pubblicare il resto lascerebbe online una frase monca («Codice della richiesta: .»), che nessuno rilegge prima.
      // Ottavo collaudo (A3, A4, B m-3): si guardano solo i testi che /sito mostra, e il codice scritto in qualunque modo
      // (`contieneIlCodiceDellaCorsa`). Il motivo è suo: non dà la colpa ai dati della vetrina.
      const conIlCodice = esito.ok && contieneIlCodiceDellaCorsa(esito.sito, lavoro);
      if (conIlCodice) {
        logger.warn('[sito-dal-pulsante] il sito dell’AD contiene il codice della corsa: non va online', { sellerId: riga.seller_id, lavoro });
        senzaSito = MOTIVI.codiceInterno;
      } else if (esito.ok) {
        // Solo un sito che regge i controlli prende il posto di quello online, col suo nome (che fa l'indirizzo).
        const cambio: Partial<RigaSitoDalPulsante> = { sito: esito.sito, nome_attivita: nomeNuovo, nome_richiesto: null, sito_stato: 'pronto', sito_errore: null, sito_il: new Date(adesso).toISOString() };
        const { data, error } = await admin
          .from('siti_dal_pulsante')
          .update(cambio)
          .eq('seller_id', riga.seller_id)
          .eq('lavoro_sito', lavoro)
          .eq('sito_stato', 'in_corso')
          .select(COLONNE_SITO_DAL_PULSANTE);
        if (!error) {
          if (Array.isArray(data) && data.length) return data[0] as unknown as RigaSitoDalPulsante;
          // Nessuna riga toccata: nel frattempo la corsa l'ha chiusa un altro (i 45 minuti, o una corsa nuova). Si
          // dice alla pagina com'è davvero la riga, non l'esito che non è entrato (collaudo del 10/12).
          return await rileggi();
        }
        // Il database non lo salva: si riprova al controllo dopo, ma non oltre i 45 minuti (G1).
        logger.warn('[sito-dal-pulsante] esito non salvato', { sellerId: riga.seller_id, lavoro, message: error.message, code: (error as { code?: string }).code ?? null });
        if (!scaduta) return riga;
        senzaSito = MOTIVI.fuoriTempo;
      } else {
        logger.warn('[sito-dal-pulsante] il sito dell’AD non regge i controlli', { sellerId: riga.seller_id, lavoro, motivo: esito.motivo });
        senzaSito = MOTIVI.nonAmmesso;
      }
    } else if (r.stato === 'errore') {
      logger.warn('[sito-dal-pulsante] l’AD non è riuscito a finire', { sellerId: riga.seller_id, lavoro, errore: r.errore ?? null });
      senzaSito = MOTIVI.nonFinito;
    } else if (scaduta) {
      logger.warn('[sito-dal-pulsante] il sito non è arrivato in 45 minuti: la pressione torna al negozio', { sellerId: riga.seller_id, lavoro, stato: r.stato });
      senzaSito = MOTIVI.fuoriTempo;
    }
    if (!senzaSito) return riga;
    return await chiudiSenzaSito(senzaSito);
  } catch (e) {
    logger.warn('[sito-dal-pulsante] esito non letto', { sellerId: riga.seller_id, errore: String(e) });
    if (!scaduta) return riga;
    // Anche se qualcosa lancia, dopo 45 minuti la corsa si chiude senza sito (G1): mai «in corso» per sempre.
    try {
      return await chiudiSenzaSito(MOTIVI.fuoriTempo);
    } catch (e2) {
      logger.warn('[sito-dal-pulsante] corsa scaduta non chiusa: si riprova al prossimo controllo', { sellerId: riga.seller_id, errore: String(e2) });
      return riga;
    }
  }
}

/** La riga del negozio, già aggiornata con l'esito dell'AD. `spenta` prima della 999zt. */
export async function rigaAggiornata(admin: SupabaseClient, sellerId: string, adesso: number): Promise<{ spenta: true } | { spenta: false; riga: RigaSitoDalPulsante | null } | { guasto: true }> {
  const r = await admin.from('siti_dal_pulsante').select(COLONNE_SITO_DAL_PULSANTE).eq('seller_id', sellerId).maybeSingle();
  if (r.error) return tabellaNonAncoraCreata(r.error) ? { spenta: true } : { guasto: true };
  const riga = r.data as unknown as RigaSitoDalPulsante | null;
  if (!riga) return { spenta: false, riga: null };
  // Una seconda volta, per sicurezza: la riga è del negozio entrato, o niente.
  if (comeId(riga.seller_id) !== sellerId) return { spenta: false, riga: null };
  return { spenta: false, riga: await aggiornaIlSitoDelPulsante(admin, riga, adesso) };
}

/** I campi del sito che /sito non mostra a nessuno: le note per il team, le cose da chiedere al negozio, le fonti. */
const SOLO_PER_IL_TEAM = new Set(['note', 'daConfermare', 'fonti']);

/**
 * Il testo ridotto alle sole cifre esadecimali: spazi, trattini di ogni tipo e caratteri invisibili non contano.
 * Nono collaudo (A-5): prima si riducono le forme larghe alle normali (NFKC). Le cifre a larghezza piena («３ｆ２ａ…»,
 * quelle delle tastiere giapponesi e cinesi) si leggono come le nostre, e il codice scritto così passava.
 */
const soloCifre = (t: string) => t.normalize('NFKC').toLowerCase().replace(/[^0-9a-f]/g, '');

/**
 * Ottavo collaudo (A3, A4) — IL CODICE DELLA CORSA NEI TESTI CHE /sito MOSTRA.
 *
 * Prima si cercava il codice in tutto il sito, scritto con i trattini. Due difetti:
 *  · il codice solo nelle note per il team, che /sito non mostra, faceva scartare un sito buono, e il negozio perdeva
 *    uno dei suoi 3 tentativi del giorno;
 *  · il codice senza trattini, con gli spazi, col trattino che non va a capo (U+2011) o con uno spazio invisibile
 *    passava, e andava online.
 * Adesso si guardano tutti i testi del sito tranne i campi solo per il team, ridotti alle sole cifre esadecimali e
 * messi in fila. Il codice si cerca ridotto allo stesso modo (32 cifre). Un testo normale non le contiene per caso:
 * il codice è casuale, e 32 cifre esadecimali giuste di fila hanno una probabilità su 16^32.
 */
export function contieneIlCodiceDellaCorsa(sito: BozzaSitoOrdine, codice: string): boolean {
  const cercato = soloCifre(codice);
  if (cercato.length < 32) return false;
  const testi: string[] = [];
  const raccogli = (v: unknown) => {
    if (typeof v === 'string') testi.push(v);
    else if (Array.isArray(v)) v.forEach(raccogli);
    else if (v && typeof v === 'object') Object.values(v).forEach(raccogli);
  };
  for (const [campo, valore] of Object.entries(sito ?? {})) if (!SOLO_PER_IL_TEAM.has(campo)) raccogli(valore);
  return soloCifre(testi.join(' ')).includes(cercato);
}

function contoDalDatabase(v: unknown): Conto | null {
  const o = v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
  const n = (k: string) => (typeof o?.[k] === 'number' && Number.isFinite(o[k]) ? (o[k] as number) : null);
  const usati = n('usati'); const tetto = n('tetto'); const oggi = n('oggi'); const giorno = n('tetto_giorno');
  const oggiNegozio = n('oggi_negozio'); const tettoNegozio = n('tetto_negozio_giorno');
  // Il tetto del mese è `null` per l'abbonato (Nicola, 10/12/2026: nessun tetto del mese). Un `null` scritto si
  // accetta; un tetto che manca o non è un numero no, come gli altri campi.
  const senzaTettoDelMese = o?.tetto === null;
  if (usati === null || (tetto === null && !senzaTettoDelMese) || oggi === null || giorno === null || oggiNegozio === null || tettoNegozio === null) return null;
  return { usati, tetto, oggi, tetto_giorno: giorno, oggi_negozio: oggiNegozio, tetto_negozio_giorno: tettoNegozio };
}

function statoDallaRiga(sellerId: string, riga: RigaSitoDalPulsante | null, abbonato: boolean, conto: Conto | null): StatoPerIlNegozio {
  // Ottavo collaudo (A2): la stessa definizione di «online» del preventivo e di /sito (`haLePagine`).
  const online = !!riga && haLePagine(riga.sito);
  const percorso = online && riga ? percorsoDelSito(sellerId, riga.nome_attivita) : null;
  return {
    acceso: true,
    puoGenerare: true,
    perche: null,
    stato: riga?.sito_stato ?? 'nessuno',
    online,
    indirizzo: percorso ? `${env.appUrl()}${percorso}` : null,
    onlineDal: online ? riga?.sito_il ?? null : null,
    motivo: riga && (riga.sito_stato === 'errore' || riga.sito_stato === 'da_collegare') ? motivoPerIlNegozio(riga.sito_errore) : null,
    abbonato,
    pagine: paginePerFascia(fasciaDelPulsante(abbonato)),
    conto: conto
      ? {
          usati: conto.usati, tetto: conto.tetto, rimasti: conto.tetto === null ? null : Math.max(0, conto.tetto - conto.usati), oggiCePosto: conto.oggi < conto.tetto_giorno,
          provatiOggi: conto.oggi_negozio, tettoOggi: conto.tetto_negozio_giorno,
        }
      : null,
  };
}

/**
 * Lo stato di chi non può premere (`puoGenerare` falso). Con un `perche` il riquadro lo dice al posto del pulsante
 * (quinto collaudo: «Prima scrivi il nome del tuo negozio nel profilo» si perdeva); con `null` non si mostra.
 */
export const statoNascosto = (perche: string | null, acceso = true): StatoPerIlNegozio => ({
  acceso, puoGenerare: false, perche, stato: 'nessuno', online: false, indirizzo: null, onlineDal: null,
  motivo: null, abbonato: false, pagine: paginePerFascia('business'), conto: null,
});
const SPENTO: StatoPerIlNegozio = statoNascosto(MESSAGGI.spento, false);

/**
 * Lo stato per la pagina «Sito web»: lo stato dell'ultima richiesta, il sito online e il suo indirizzo, il conto
 * del mese e se oggi c'è ancora posto. Fa anche il controllo dell'esito, come la pagina degli ordini di SDG.
 * `null` se non si riesce a leggere (la rotta risponde «riprova»).
 */
export async function statoPerIlNegozio(sellerIdGrezzo: string, adesso = Date.now()): Promise<StatoPerIlNegozio | null> {
  const sellerId = comeId(sellerIdGrezzo);
  if (!UUID.test(sellerId)) return null;
  try {
    const admin = getAdminSupabase();
    const letta = await rigaAggiornata(admin, sellerId, adesso);
    if ('guasto' in letta) return null;
    if (letta.spenta) return SPENTO;
    const permesso = await puoPremere(admin, sellerId);
    if (permesso.esito === 'guasto') return null;
    const abbonato = permesso.esito === 'ok' ? permesso.abbonato : await negozioAbbonato(admin, sellerId);
    // Decimo collaudo (B M-2): senza l'abbonamento letto il conto del mese non si sa. Il riquadro dice «non riesco a
    // leggere», mai il tetto della versione sbagliata.
    if (abbonato === null) return null;
    const c = await admin.rpc('conto_sito_dal_pulsante', { p_seller: sellerId, p_abbonato: abbonato });
    if (c.error && tabellaNonAncoraCreata(c.error)) return SPENTO;
    const stato = statoDallaRiga(sellerId, letta.riga, abbonato, c.error ? null : contoDalDatabase(c.data));
    return permesso.esito === 'ok' ? stato : { ...stato, puoGenerare: false, perche: permesso.messaggio };
  } catch (e) {
    logger.warn('[sito-dal-pulsante] stato non letto', { sellerId, errore: String(e) });
    return null;
  }
}

/** Misura come il nodo «Controlla il lavoro» del flusso 14, ma in byte: la routine dell'AD regge 64 KB, non 64 mila lettere. */
const byte = (x: unknown) => Buffer.byteLength(JSON.stringify(x), 'utf8');

/**
 * Il lavoro per l'AD: il compito, lo schema e i dati pubblici del negozio. Gli stessi di `negoziCheAspettanoLaBozza`
 * (lib/agenzia/bozze-in-attesa.ts): mai i dati del titolare, mai prezzi, telefoni o email. Se non sta nei 60 KB del
 * flusso 14 si tolgono prima i campi della scheda, poi i prodotti, poi la descrizione.
 *
 * Sesto collaudo (grave): «90 · Chiedi all'AD» tiene in memoria l'ultima risposta di ogni flusso, riconosciuta
 * dall'impronta della richiesta (compito, dati, schema). Il lavoro del pulsante era uguale a ogni pressione, quindi
 * «Rifai il sito» e «Riprova» tornavano dalla memoria: lo stesso sito di prima (o lo stesso sito scartato), con la
 * pressione contata e l'AD fermo. Adesso `dati.lavoro_id` porta il codice della corsa, come fa il flusso 28: ogni
 * pressione è una richiesta nuova. Sta dentro i dati prima della misura, quindi conta nei 60 KB.
 */
export async function lavoroPerLAd(sellerId: string, nome: string, fascia: Abbonamento, lavoro: string): Promise<Lavoro> {
  const pubblici = await datiPubbliciDiUnNegozio(sellerId);
  if (!pubblici) throw new Error('i dati del negozio non si leggono');
  const base = datiPerIlSito({ nome, tipo: pubblici.tipo ?? 'altro', citta: pubblici.citta ?? 'Piacenza', indirizzo: pubblici.indirizzo, fascia, scheda: null, nota: null });
  const v = pubblici.dati;
  const prove = [
    { descrizione: v.descrizione, prodotti: v.prodotti, prodotti_tipici: v.prodotti_tipici, campi_della_scheda: v.campi_della_scheda, punti_di_forza: v.punti_di_forza },
    { descrizione: v.descrizione, prodotti: v.prodotti, prodotti_tipici: v.prodotti_tipici, campi_della_scheda: {}, punti_di_forza: v.punti_di_forza },
    { descrizione: v.descrizione, prodotti: v.prodotti.slice(0, 10), prodotti_tipici: v.prodotti_tipici.slice(0, 6), campi_della_scheda: {}, punti_di_forza: [] },
    { descrizione: v.descrizione ? v.descrizione.slice(0, 400) : null, prodotti: [], prodotti_tipici: [], campi_della_scheda: {}, punti_di_forza: [] },
  ];
  for (const dalla_vetrina of prove) {
    const dati = { lavoro_id: lavoro, ...base, dalla_vetrina };
    if (byte({ compito: COMPITO_SITO_DAL_PULSANTE, dati, schema: SCHEMA_SITO }) <= TETTI_FLUSSO_14.richiesta) {
      return { flusso: FLUSSO, compito: COMPITO_SITO_DAL_PULSANTE, schema: SCHEMA_SITO, dati };
    }
  }
  throw new Error('il lavoro non sta nei 60 KB del flusso 14');
}

/**
 * Il pulsante «Genera il mio sito» (o «Rifai il sito»). Prende la corsa nel database, coi tetti; poi, e solo se
 * l'ha presa, legge i dati del negozio e manda il lavoro a n8n. Se è certo che n8n non l'ha preso, la corsa si
 * rimette subito «da collegare» col motivo e non conta. Nel dubbio resta in corso: se il sito non arriva entro
 * 45 minuti, la pressione del mese torna al negozio (regola del 10/12 alle 11:57). Non lancia mai.
 */
export async function generaIlSito(sellerIdGrezzo: string, adesso = Date.now()): Promise<EsitoGenera> {
  const sellerId = comeId(sellerIdGrezzo);
  if (!UUID.test(sellerId)) return { esito: 'escluso', messaggio: MESSAGGI.soloNegozi };
  try {
    const admin = getAdminSupabase();
    // Prima si chiude una corsa ferma da 45 minuti: altrimenti resterebbe «in corso» per sempre.
    const letta = await rigaAggiornata(admin, sellerId, adesso);
    if ('guasto' in letta) return { esito: 'guasto', messaggio: MESSAGGI.guasto };
    if (letta.spenta) return { esito: 'spento', messaggio: MESSAGGI.spento };
    const permesso = await puoPremere(admin, sellerId);
    if (permesso.esito !== 'ok') return permesso;
    const { nome, abbonato } = permesso;
    const fascia = fasciaDelPulsante(abbonato);

    const lavoro = randomUUID();
    const presa = await admin.rpc('chiedi_sito_dal_pulsante', { p_seller: sellerId, p_abbonato: abbonato, p_lavoro: lavoro, p_nome: nome, p_fascia: fascia });
    if (presa.error) {
      if (tabellaNonAncoraCreata(presa.error)) return { esito: 'spento', messaggio: MESSAGGI.spento };
      logger.warn('[sito-dal-pulsante] corsa non presa', { sellerId, message: presa.error.message });
      return { esito: 'guasto', messaggio: MESSAGGI.guasto };
    }
    const esito = (presa.data as { esito?: unknown } | null)?.esito;
    const conto = contoDalDatabase(presa.data);
    if (esito === 'in_corso') {
      // Ottavo collaudo (A5): due pressioni nello stesso istante sulla prima corsa del negozio. Questa ha letto la riga
      // prima che l'altra la scrivesse, quindi non ne ha una, ma il database dice «in corso». La risposta entra nella
      // memoria del riquadro: deve dire «in preparazione», mai «nessuna corsa». La riga mancante si fa come la
      // scriverebbe la 999zt: nessun sito online, la corsa col nome del negozio.
      const inCorsoOra: RigaSitoDalPulsante = letta.riga
        ? { ...letta.riga, sito_stato: 'in_corso' }
        : { seller_id: sellerId, nome_attivita: nome, nome_richiesto: nome, fascia, sito: null, sito_stato: 'in_corso', lavoro_sito: null, sito_errore: null, sito_il: null, aggiornato_il: new Date(adesso).toISOString() };
      return { esito: 'gia_in_corso', stato: statoDallaRiga(sellerId, inCorsoOra, abbonato, conto) };
    }
    // Le volte vere, non il tetto (quinto collaudo): chi torna alla versione gratis con 15 siti nel mese legge 15.
    // Il tetto del mese c'è solo per la versione gratis (Nicola, 10/12/2026). Se il database ferma un abbonato
    // per il mese senza dire il numero, non se ne inventa uno: si dice che qualcosa non va da parte nostra.
    if (esito === 'tetto_mese') {
      const tettoMese = conto?.tetto ?? tettoDelMese(abbonato);
      return { esito: 'tetto_mese', messaggio: tettoMese === null ? MESSAGGI.guasto : MESSAGGI.tettoMese(conto?.usati ?? tettoMese, tettoMese, abbonato) };
    }
    if (esito === 'tetto_negozio_giorno') return { esito: 'tetto_negozio_giorno', messaggio: MESSAGGI.tettoNegozio(conto?.oggi_negozio ?? conto?.tetto_negozio_giorno ?? 3) };
    if (esito === 'tetto_giorno') return { esito: 'tetto_giorno', messaggio: MESSAGGI.tettoGiorno };
    if (esito !== 'presa') return { esito: 'guasto', messaggio: MESSAGGI.guasto };

    // Come la 999zt: il nome nuovo aspetta in `nome_richiesto`; il sito online, se c'è, tiene il suo.
    const vecchia = letta.riga;
    const inCorso: RigaSitoDalPulsante = {
      seller_id: sellerId, sito: vecchia?.sito ?? null, sito_il: vecchia?.sito_il ?? null,
      nome_attivita: vecchia?.sito ? vecchia.nome_attivita : nome, nome_richiesto: nome,
      fascia, sito_stato: 'in_corso', lavoro_sito: lavoro, sito_errore: null, aggiornato_il: new Date(adesso).toISOString(),
    };

    // I dati del negozio si leggono DOPO la presa: un secondo clic non fa una seconda lettura. Nel `try` c'è solo
    // il mandare il lavoro (quinto collaudo): un errore DOPO che n8n ha detto sì non deve mai rimettere la corsa.
    // Sesto collaudo (B-m5): i dati che non si leggono, un lavoro oltre i 60 KB e il collegamento con l'AD non
    // acceso sono guasti nostri: il negozio legge `MOTIVI.nostro`, non «il servizio non risponde», e noi li
    // troviamo nel log degli errori (Sentry).
    let partito: Awaited<ReturnType<typeof avviaLavoro>> | null = null;
    let motivo: string = MOTIVI.nonPartito;
    try {
      const job = await lavoroPerLAd(sellerId, nome, fascia, lavoro);
      if (!adCollegato()) {
        motivo = MOTIVI.nostro;
        logger.error('[sito-dal-pulsante] il collegamento con l’AD non è acceso (manca N8N_SCHEDA_SEGRETO): la corsa si rimette e non conta', { sellerId, lavoro });
      } else {
        const prima = { nome, lavoro: 'sito-dal-pulsante', fascia };
        partito = await avviaLavoro(lavoro, VENDITORE_DEL_PULSANTE, taglia(`Sito dal pulsante · ${nome}`, 120), prima, job);
      }
    } catch (e) {
      motivo = MOTIVI.nostro;
      logger.error('[sito-dal-pulsante] lavoro non preparato: la corsa si rimette e non conta', { sellerId, lavoro, errore: String(e instanceof Error ? e.message : e) });
    }
    // Collaudo del 10/12: n8n che non risponde in tempo può aver preso il lavoro, e l'AD lo scrive lo stesso.
    // Allora la corsa resta «in corso» col suo codice: la chiude la lettura dell'esito (pagina o lavoro a orario)
    // oppure, dopo 45 minuti senza sito, il database, che restituisce la pressione del mese (regola del 10/12
    // alle 11:57). Si rimette subito solo quando è certo che n8n non ha niente (`avviaLavoro`, lib/agenti/n8n.ts).
    if (partito && !partito.ok && partito.forseArrivato) {
      logger.warn('[sito-dal-pulsante] n8n non ha confermato: la corsa resta in corso fino al sito o ai 45 minuti', { sellerId, lavoro, errore: partito.errore ?? null });
    }
    if (partito && (partito.ok || partito.forseArrivato)) return { esito: 'partito', stato: statoDallaRiga(sellerId, inCorso, abbonato, conto) };
    if (partito) logger.warn('[sito-dal-pulsante] n8n non ha preso il lavoro: la corsa si rimette e non conta', { sellerId, lavoro, errore: partito.errore ?? null });

    // Quinto collaudo: se il database non rimette la corsa, il riquadro diceva «non è partito» mentre la riga
    // restava «in corso». Si riprova una volta; se non va, la corsa è davvero in corso fino ai 45 minuti (poi la
    // pressione torna) e il negozio vede quello, una cosa sola.
    if (await rimettiLaCorsa(admin, sellerId, lavoro, motivo)) return { esito: 'non_partito', messaggio: motivo };
    logger.error('[sito-dal-pulsante] corsa non rimessa: resta in corso fino ai 45 minuti', { sellerId, lavoro });
    return { esito: 'partito', stato: statoDallaRiga(sellerId, inCorso, abbonato, conto) };
  } catch (e) {
    logger.warn('[sito-dal-pulsante] pulsante non riuscito', { sellerId, errore: String(e) });
    return { esito: 'guasto', messaggio: MESSAGGI.guasto };
  }
}

/**
 * Rimette la corsa che n8n di sicuro non ha: due tentativi. Vero se il database ha risposto. Non lancia mai.
 * La pressione rimessa non conta da nessuna parte: né nel mese, né nei 3 al giorno del negozio, né nei 10 di tutti.
 * Lo ha deciso Nicola il 10/12/2026 alle 22:10: una pressione che n8n non ha preso non è una prova del negozio.
 */
export async function rimettiLaCorsa(admin: SupabaseClient, sellerId: string, lavoro: string, motivo: string): Promise<boolean> {
  for (let tentativo = 1; tentativo <= 2; tentativo += 1) {
    try {
      const r = await admin.rpc('sito_dal_pulsante_non_partito', { p_lavoro: lavoro, p_motivo: motivo });
      if (!r.error) return true;
      logger.warn('[sito-dal-pulsante] corsa non rimessa', { sellerId, lavoro, tentativo, message: r.error.message });
    } catch (e) {
      logger.warn('[sito-dal-pulsante] corsa non rimessa', { sellerId, lavoro, tentativo, errore: String(e) });
    }
  }
  return false;
}

/**
 * Il tempo del passo del pulsante nel lavoro a orario (quinto collaudo): quello che resta dei due minuti dopo gli
 * ordini di SDG, ma mai meno di 20 secondi. Con n8n lento gli ordini prendevano tutto e il pulsante restava a zero
 * a ogni giro: le corse si chiudevano solo aprendo la pagina.
 */
export const TEMPO_MINIMO_DEL_PULSANTE_MS = 20_000;
export const tempoPerIlPulsante = (trascorsi: number): number => Math.max(TEMPO_MINIMO_DEL_PULSANTE_MS, 120_000 - trascorsi);

/**
 * 10/12/2026 (collaudo) — LE CORSE IN CORSO SI CHIUDONO ANCHE SENZA IL NEGOZIO. Prima il sito andava online solo
 * quando il negozio riapriva la pagina «Sito web». Lo chiama il lavoro a orario dei siti dei clienti
 * (app/api/cron/siti-dei-clienti, ogni dieci minuti), dalla corsa più vecchia, finché c'è tempo. Prima della 999zt
 * la tabella non c'è: `spento`, e il lavoro resta verde. Non lancia mai.
 */
export async function aggiornaLeCorseDelPulsante(
  admin: SupabaseClient,
  opzioni: { quante?: number; entroMs?: number } = {},
): Promise<{ raccolte: number; spento: string | null; guasto: string | null }> {
  const inizio = Date.now();
  const { quante = 10, entroMs = 120_000 } = opzioni;
  try {
    const r = await admin
      .from('siti_dal_pulsante')
      .select(COLONNE_SITO_DAL_PULSANTE)
      .eq('sito_stato', 'in_corso')
      .order('aggiornato_il', { ascending: true })
      .limit(quante);
    if (r.error) {
      return tabellaNonAncoraCreata(r.error)
        ? { raccolte: 0, spento: 'manca la migrazione 999zt', guasto: null }
        : { raccolte: 0, spento: null, guasto: r.error.message };
    }
    let raccolte = 0;
    for (const riga of (r.data ?? []) as unknown as RigaSitoDalPulsante[]) {
      if (Date.now() - inizio >= entroMs) break;
      const x = await aggiornaIlSitoDelPulsante(admin, riga);
      if (x.sito_stato !== riga.sito_stato) raccolte += 1;
    }
    return { raccolte, spento: null, guasto: null };
  } catch (e) {
    return { raccolte: 0, spento: null, guasto: String(e instanceof Error ? e.message : e) };
  }
}
