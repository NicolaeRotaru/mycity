import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getAdminSupabase } from '@/lib/supabase/server';
import { logger } from '@/lib/logger';
import { adCollegato, avviaLavoro, leggiLavoro, type Lavoro } from '@/lib/agenti/n8n';
import { FLUSSO } from '@/lib/agenti/compito';
import { tabellaNonAncoraCreata } from '@/lib/digitalizzazione/tabella-mancante';
import { TETTI_FLUSSO_14 } from './piano-completo-ad';
import { ATTESA_MASSIMA_PEZZO_MS } from './pezzi-dell-ordine';
import { SCHEMA_SITO, pagineDalContenuto, sitoDallaRisposta, taglia, type BozzaSitoOrdine } from './sito-dell-ordine-ad';
import type { ContenutoSito } from './sito-finito/contenuto';
import { fraseMostrabile } from './rapporto';
import { haUnNomeDiPersona } from './nomi-di-persona';
import { datiPubbliciDiUnNegozio } from './bozze-in-attesa';
import { haLePagine } from './sito-del-pulsante-conta';
import { MOTIVI, OGGI_FINITO, fraseTettoMese, fraseTettoNegozio, tettoDelMese } from './sito-dal-pulsante-pagina';
import {
  COLONNE_SITO_DAL_PULSANTE,
  MESSAGGI,
  VENDITORE_DEL_PULSANTE,
  contieneIlCodiceDellaCorsa,
  fasciaDelPulsante,
  puoPremere,
  rigaAggiornata,
  rimettiLaCorsa,
  type RigaSitoDalPulsante,
} from './sito-dal-pulsante';
import {
  FRASI_RITOCCO,
  MESSAGGIO_MASSIMO,
  PEZZI,
  eUnPezzo,
  fraseFuoriTema,
  pezziDelSito,
  testoDiOggi,
  type ChiScrive,
  type MessaggioDelRitocco,
  type Pezzo,
  type StatoDelPezzo,
  type StatoDelRitocco,
} from './ritocco-del-sito-pagina';

/**
 * «RIFAI» SU UN PEZZO SOLO DEL SITO, CON UNA CHAT SUL COMPITO — 11/12/2026 (migrazione 999zu). SOLO LATO SERVER.
 *
 * Il negozio col sito del pulsante online sceglie un pezzo (la copertina, i tre momenti, «Cosa offriamo»…) e scrive
 * cosa vuole cambiare. Il messaggio va all'AD sulla strada di sempre (flusso n8n 14 → «90 · Chiedi all'AD», nessuna
 * API a pagamento), con il pezzo, il suo testo di oggi, la chat e i dati della vetrina. L'AD risponde con UNO di tre
 * esiti (`COMPITO_RITOCCO_SITO`, schema stretto):
 *  · «fatto»: il pezzo riscritto, nella stessa forma. Si cambia SOLO quel pezzo: le altre chiavi del contenuto restano
 *    gli oggetti di prima, identici al byte (`esitoDelRitocco`). Il sito nuovo passa dagli stessi controlli del sito
 *    intero (`sitoDallaRisposta`, `contieneIlCodiceDellaCorsa`); se non regge, resta online quello di prima. Quello
 *    di prima va in archivio da solo, col grilletto della 999zt: non si cancella;
 *  · «domanda»: una domanda sola, se la richiesta non si capisce. La seconda domanda non si fa: il ritocco finisce
 *    senza cambiare niente;
 *  · «fuori_tema»: un no gentile, con la nostra frase («Qui posso solo cambiare … del tuo sito»).
 *
 * Il conto è quello del sito intero (999zt, gli stessi tetti): un ritocco è una pressione. La domanda dell'AD e la
 * risposta del negozio sono la stessa pressione. Ogni fine senza modifica (fuori tema, seconda domanda, sito che non
 * regge, 45 minuti) restituisce la pressione del mese, come fa oggi il sito intero. Un ritocco e un sito intero non
 * vanno mai insieme: usano la stessa riga di `siti_dal_pulsante`, «in corso» per tutti e due.
 *
 * Le funzioni qui NON LANCIANO MAI: rispondono con un esito, e il motivo in parole semplici per il negozio.
 */

// ———————————————————————————————— il compito per l'AD

export const COMPITO_RITOCCO_SITO = `Sei l'AD digitale di MyCity. Un negozio di Piacenza ha già il suo sito online, scritto da te, e vuole cambiare UN PEZZO SOLO. Il resto del sito non lo tocchi e non lo vedi.

COSA HAI, in «dati»: «pezzo» (il nome che legge il negozio, le chiavi da riscrivere e il loro «contenuto_di_oggi», nella stessa forma che devi restituire), «chat» (i messaggi fra la pagina, il negozio e te, in ordine: l'ultimo è la richiesta), «domande_gia_fatte» (quante domande hai già fatto al negozio in questo ritocco), «locale» (nome, tipo, città) e «dalla_vetrina» (la descrizione, i nomi dei prodotti senza prezzi, i campi della scheda, i punti di forza: dati che il negozio mostra già in pubblico). «lavoro_id» è solo il codice di questa richiesta: non scriverlo mai.

RISPONDI CON UNO DI TRE ESITI, nel campo «esito»:
- «fatto»: hai capito cosa cambiare. In «contenuto» metti SOLO le chiavi del pezzo, tutte, nella stessa forma di «contenuto_di_oggi», riscritte come chiede il negozio; quello che non chiede di cambiare lo lasci com'è. In «cosa_ho_cambiato» una frase sola, per il negozio, su cosa hai cambiato. «domanda» e «messaggio» null.
- «domanda»: la richiesta non si capisce e non puoi indovinarla. Scrivi in «domanda» UNA domanda sola, corta e concreta, per il negozio. Puoi farlo solo se «domande_gia_fatte» è 0: dopo, scegli fra «fatto» e «fuori_tema». «contenuto» null.
- «fuori_tema»: la richiesta non riguarda questo pezzo (un altro pezzo, i prezzi, gli orari, il telefono, una cosa che non è il sito). «contenuto» null, «messaggio» una frase gentile.

LE REGOLE DEL SITO, che non si rompono mai, anche se il negozio le chiede:
- MAI prezzi, nemmeno indicativi.
- MAI telefoni, email, indirizzi web, orari di apertura: li mette il sito da solo, coi dati veri del negozio.
- MAI voti, stelle o numero di recensioni di Google o TripAdvisor, MAI testi o nomi di chi scrive le recensioni.
- MAI nomi di persone (titolare, dipendenti, clienti): solo il nome del locale.
- MAI prodotti inventati: nelle «voci» e nei testi solo prodotti che sono nei dati. Se il negozio nomina un prodotto che nei dati non c'è, puoi scriverlo solo perché te l'ha detto lui nella chat.
- MAI frasi da bozza («da confermare», «sarà inserito», «metteremo»): il sito è online.
- Mai superlativi che non si possono provare («il migliore», «l'unico»). Niente gioco (Sisal, scommesse) né tabacco.
- I nomi dei prodotti come li direbbe un cliente al banco: niente grammi, formati, codici, marche ripetute.

COME SCRIVERE: italiano semplice e caldo, frasi di al massimo 25 parole, il tono del negozio, cose sue e non frasi buone per tutti.

In «risultato» metti l'oggetto che rispetta lo schema.`;

const PROPRIETA_DEL_CONTENUTO = SCHEMA_SITO.properties.contenuto.properties as Record<string, unknown>;

/** La chiave del contenuto come la scrive l'AD (la forma dello schema del sito) e come la tiene il sito. */
const CHIAVE_DELL_AD: Partial<Record<keyof ContenutoSito, string>> = { momentiTitolo: 'momenti_titolo', momentiIntro: 'momenti_intro', comeArrivare: 'come_arrivare' };
const chiaveAd = (k: keyof ContenutoSito): string => CHIAVE_DELL_AD[k] ?? k;
export const chiaviAdDelPezzo = (pezzo: Pezzo): string[] => PEZZI[pezzo].chiavi.map(chiaveAd);

/** Lo schema stretto della risposta: tre esiti, e nel «fatto» solo le chiavi del pezzo. */
export function schemaDelRitocco(pezzo: Pezzo) {
  const chiavi = chiaviAdDelPezzo(pezzo);
  return {
    type: 'object',
    additionalProperties: false,
    required: ['esito', 'contenuto', 'cosa_ho_cambiato', 'domanda', 'messaggio'],
    properties: {
      esito: { enum: ['fatto', 'domanda', 'fuori_tema'] },
      contenuto: {
        type: ['object', 'null'],
        additionalProperties: false,
        required: chiavi,
        properties: Object.fromEntries(chiavi.map((k) => [k, PROPRIETA_DEL_CONTENUTO[k]])),
      },
      cosa_ho_cambiato: { type: ['string', 'null'], description: 'una frase per il negozio, al massimo 200 caratteri' },
      domanda: { type: ['string', 'null'], description: 'una domanda sola, al massimo 200 caratteri' },
      messaggio: { type: ['string', 'null'] },
    },
  } as const;
}

/** Il contenuto del sito nella forma dello schema (quella che scrive l'AD), per rimetterlo nei controlli. */
export function rispostaDalContenuto(c: ContenutoSito): Record<string, unknown> {
  return {
    occhiello: c.occhiello, titolo: c.titolo, sottotitolo: c.sottotitolo, momenti_titolo: c.momentiTitolo, momenti_intro: c.momentiIntro,
    momenti: c.momenti, perche: c.perche, locale: c.locale, offerta: c.offerta, citta: c.citta, come_arrivare: c.comeArrivare,
    novita: c.novita, domande: c.domande, palette: c.palette,
  };
}

// ———————————————————————————————— la risposta dell'AD, controllata

const corto = (t: string) => t.toWellFormed().replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim();

const RispostaRitocco = z.object({
  esito: z.enum(['fatto', 'domanda', 'fuori_tema']),
  contenuto: z.record(z.string(), z.unknown()).nullable().optional(),
  cosa_ho_cambiato: z.string().nullable().optional(),
  domanda: z.string().nullable().optional(),
  messaggio: z.string().nullable().optional(),
});

export type EsitoDelRitocco =
  | { esito: 'fatto'; sito: BozzaSitoOrdine; frase: string }
  | { esito: 'domanda'; domanda: string }
  | { esito: 'seconda_domanda' }
  | { esito: 'fuori_tema'; messaggio: string }
  | { esito: 'scartato'; motivo: string; perIlTeam: string; frase: string };

/** Una frase che il negozio legge nella chat: corta, e senza prezzi, contatti, orari o nomi di persona. */
function fraseDellaChat(t: unknown, nomeLocale: string): string | null {
  const pulita = typeof t === 'string' ? taglia(corto(t), 300) : '';
  if (pulita.length < 2) return null;
  const nome = nomeLocale.trim().toLowerCase();
  const senzaNome = nome.length >= 2 ? pulita.split(new RegExp(nome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi')).join(' il locale ') : pulita;
  if (!fraseMostrabile(senzaNome, 2, 10_000) || haUnNomeDiPersona(senzaNome)) return null;
  return pulita;
}

/**
 * LA RISPOSTA DELL'AD SU UN PEZZO — pura, senza database: la provano le prove al byte.
 *
 * «fatto»: le chiavi del contenuto devono essere ESATTAMENTE quelle del pezzo. Una chiave in più (un altro pezzo) fa
 * scartare tutta la risposta: non si pubblica una parte e si butta il resto in silenzio. Il pezzo nuovo si rimette
 * nel contenuto intero di oggi e il sito passa da `sitoDallaRisposta`, come un sito intero; poi del risultato si
 * prendono SOLO le chiavi del pezzo, e tutte le altre restano gli oggetti del sito di prima (`{ ...prima, ...pezzo }`):
 * identiche al byte, anche se i controlli le avessero ripulite. Infine il codice della corsa (e quello del lavoro di
 * adesso) non deve comparire nei testi che /sito mostra (`contieneIlCodiceDellaCorsa`).
 */
export function esitoDelRitocco(
  sito: BozzaSitoOrdine,
  pezzo: Pezzo,
  grezza: unknown,
  nomeLocale: string,
  codici: string[],
  domandeFatte: number,
): EsitoDelRitocco {
  const letta = RispostaRitocco.safeParse(grezza);
  if (!letta.success) return { esito: 'scartato', motivo: MOTIVI.ritoccoNonAmmesso, perIlTeam: 'la risposta del ritocco non ha la forma giusta', frase: FRASI_RITOCCO.scartato };
  const r = letta.data;
  if (r.esito === 'fuori_tema') return { esito: 'fuori_tema', messaggio: fraseFuoriTema(pezzo) };
  if (r.esito === 'domanda') {
    if (domandeFatte >= 1) return { esito: 'seconda_domanda' };
    const domanda = fraseDellaChat(r.domanda, nomeLocale);
    if (!domanda) return { esito: 'scartato', motivo: MOTIVI.ritoccoNonAmmesso, perIlTeam: 'la domanda dell’AD è vuota o ha un dato che non mostriamo', frase: FRASI_RITOCCO.domandaScartata };
    if (codici.some((c) => contieneIlCodiceDellaCorsa({ testo: domanda } as unknown as BozzaSitoOrdine, c))) {
      return { esito: 'scartato', motivo: MOTIVI.ritoccoCodiceInterno, perIlTeam: 'la domanda contiene il codice della corsa', frase: FRASI_RITOCCO.domandaScartata };
    }
    return { esito: 'domanda', domanda };
  }

  // «fatto»
  const prima = sito.contenuto;
  if (!prima) return { esito: 'scartato', motivo: MOTIVI.ritoccoNonAmmesso, perIlTeam: 'il sito online non ha un contenuto da ritoccare', frase: FRASI_RITOCCO.scartato };
  const pezzoNuovo = r.contenuto ?? null;
  const attese = chiaviAdDelPezzo(pezzo);
  const arrivate = pezzoNuovo ? Object.keys(pezzoNuovo) : [];
  if (!pezzoNuovo || arrivate.some((k) => !attese.includes(k)) || attese.some((k) => !(k in pezzoNuovo))) {
    return { esito: 'scartato', motivo: MOTIVI.ritoccoNonAmmesso, perIlTeam: `il ritocco di ${pezzo} tocca chiavi diverse da quelle del pezzo (${arrivate.join(', ') || 'nessuna'})`, frase: FRASI_RITOCCO.scartato };
  }
  const intero = { ...rispostaDalContenuto(prima), ...pezzoNuovo };
  const controllato = sitoDallaRisposta(
    { sottotitolo: sito.sottotitolo, contenuto: intero, da_confermare: sito.daConfermare, fonti: sito.fonti, note: sito.note },
    sito.fascia,
    nomeLocale,
  );
  if (!controllato.ok || !controllato.sito.contenuto) return { esito: 'scartato', motivo: MOTIVI.ritoccoNonAmmesso, perIlTeam: controllato.ok ? 'senza contenuto' : controllato.motivo, frase: FRASI_RITOCCO.scartato };
  const dopo = controllato.sito.contenuto;
  const soloIlPezzo = Object.fromEntries(PEZZI[pezzo].chiavi.map((k) => [k, dopo[k]])) as Partial<ContenutoSito>;
  const contenuto: ContenutoSito = { ...prima, ...soloIlPezzo };
  const nuovo: BozzaSitoOrdine = { ...sito, contenuto, pagine: pagineDalContenuto(contenuto, sito.fascia) };
  if (codici.some((c) => contieneIlCodiceDellaCorsa(nuovo, c))) return { esito: 'scartato', motivo: MOTIVI.ritoccoCodiceInterno, perIlTeam: 'il pezzo contiene il codice della corsa', frase: FRASI_RITOCCO.scartato };
  const frase = fraseDellaChat(r.cosa_ho_cambiato, nomeLocale) ?? `Ho riscritto ${PEZZI[pezzo].nome}.`;
  return { esito: 'fatto', sito: nuovo, frase: `${frase} ${FRASI_RITOCCO.fatto}` };
}

// ———————————————————————————————— il database (999zu)

export type RigaRitocco = { id: number; seller_id: string; lavoro: string; lavoro_ad: string; pezzo: Pezzo; stato: StatoDelPezzo; domande: number; aggiornato_il: string };
const COLONNE_RITOCCO = 'id, seller_id, lavoro, lavoro_ad, pezzo, stato, domande, aggiornato_il';

const rigaRitoccoValida = (x: unknown): x is RigaRitocco => {
  const o = x && typeof x === 'object' ? (x as Record<string, unknown>) : null;
  return !!o && typeof o.lavoro === 'string' && typeof o.lavoro_ad === 'string' && eUnPezzo(o.pezzo) && typeof o.stato === 'string' && typeof o.seller_id === 'string';
};

/**
 * Il ritocco di una corsa (il codice in `siti_dal_pulsante.lavoro_sito`), o `null` se la corsa è un sito intero.
 * Prima della 999zu la tabella non c'è: nessun ritocco. Ogni altro errore lancia: chi chiama riprova dopo.
 */
export async function ritoccoDellaCorsa(admin: SupabaseClient, lavoro: string): Promise<RigaRitocco | null> {
  const r = await admin.from('ritocchi_sito_dal_pulsante').select(COLONNE_RITOCCO).eq('lavoro', lavoro).limit(1);
  if (r.error) {
    if (tabellaNonAncoraCreata(r.error)) return null;
    throw new Error(r.error.message);
  }
  const riga = Array.isArray(r.data) ? r.data[0] : null;
  return rigaRitoccoValida(riga) && riga.lavoro === lavoro ? riga : null;
}

/** I messaggi di un ritocco, in ordine, solo del negozio di quel ritocco. */
async function messaggiDel(admin: SupabaseClient, ritoccoId: number, sellerId: string): Promise<MessaggioDelRitocco[]> {
  const r = await admin.from('messaggi_ritocco_sito').select('chi, testo, scritto_il, seller_id').eq('ritocco_id', ritoccoId).eq('seller_id', sellerId).order('id', { ascending: true }).limit(20);
  if (r.error || !Array.isArray(r.data)) return [];
  return (r.data as { chi: ChiScrive; testo: string; scritto_il: string; seller_id: string }[])
    .filter((m) => m.seller_id === sellerId && ['pagina', 'negozio', 'ad'].includes(m.chi))
    .map((m) => ({ chi: m.chi, testo: m.testo, il: m.scritto_il }));
}

/**
 * Guarda se il ritocco in corso è tornato, come `aggiornaIlSitoDelPulsante` per il sito intero (che lo chiama quando la
 * corsa è un ritocco). Ogni fine senza modifica passa da `ritocco_sito_senza_modifica`, che restituisce la pressione
 * del mese (la stessa funzione del sito intero, `sito_dal_pulsante_senza_sito`) e chiude il ritocco nella stessa
 * transazione. Restituisce la riga del sito aggiornata. Non lancia mai.
 */
export async function aggiornaIlRitocco(admin: SupabaseClient, riga: RigaSitoDalPulsante, ritocco: RigaRitocco, adesso = Date.now()): Promise<RigaSitoDalPulsante> {
  const lavoro = riga.lavoro_sito;
  if (riga.sito_stato !== 'in_corso' || !lavoro || lavoro !== ritocco.lavoro) return riga;
  const rileggi = async (seNonSiLegge: RigaSitoDalPulsante = riga) => {
    try {
      const ora = await admin.from('siti_dal_pulsante').select(COLONNE_SITO_DAL_PULSANTE).eq('seller_id', riga.seller_id).maybeSingle();
      return !ora.error && ora.data ? (ora.data as unknown as RigaSitoDalPulsante) : seNonSiLegge;
    } catch {
      return seNonSiLegge;
    }
  };
  // I 45 minuti si contano dall'ultimo passo della corsa: la presa, la domanda dell'AD, la risposta del negozio.
  const scaduta = adesso - Date.parse(riga.aggiornato_il) > ATTESA_MASSIMA_PEZZO_MS;
  const senzaModifica = async (motivo: string, messaggio: string | null) => {
    const chiusa = await admin.rpc('ritocco_sito_senza_modifica', { p_lavoro: lavoro, p_motivo: motivo, p_messaggio: messaggio });
    if (chiusa.error) {
      logger.warn('[ritocco-del-sito] ritocco non chiuso: si riprova al prossimo controllo', { sellerId: riga.seller_id, message: chiusa.error.message });
      return riga;
    }
    return await rileggi(chiusa.data === true ? { ...riga, sito_stato: 'errore', sito_errore: motivo, nome_richiesto: null } : riga);
  };
  try {
    // Il negozio non ha ancora risposto alla domanda: nessun lavoro da leggere, solo i 45 minuti.
    if (ritocco.stato === 'domanda') return scaduta ? await senzaModifica(MOTIVI.ritoccoSenzaRisposta, FRASI_RITOCCO.senzaRisposta) : riga;
    if (ritocco.stato !== 'in_corso') return scaduta ? await senzaModifica(MOTIVI.ritoccoNonArrivato, null) : riga;
    const r = await leggiLavoro(ritocco.lavoro_ad);
    if (r.stato === 'pronta' && r.venditore === VENDITORE_DEL_PULSANTE) {
      if (!riga.sito) return await senzaModifica(MOTIVI.ritoccoNonAmmesso, FRASI_RITOCCO.scartato);
      const e = esitoDelRitocco(riga.sito, ritocco.pezzo, r.risultato, riga.nome_attivita, [lavoro, ritocco.lavoro_ad], ritocco.domande);
      if (e.esito === 'fatto') {
        const salvato = await admin.rpc('ritocco_sito_fatto', { p_lavoro: lavoro, p_lavoro_ad: ritocco.lavoro_ad, p_sito: e.sito, p_frase: e.frase });
        if (!salvato.error) return await rileggi();
        logger.warn('[ritocco-del-sito] pezzo non salvato', { sellerId: riga.seller_id, message: salvato.error.message });
        return scaduta ? await senzaModifica(MOTIVI.ritoccoNonArrivato, FRASI_RITOCCO.nonArrivato) : riga;
      }
      if (e.esito === 'domanda') {
        const fatta = await admin.rpc('ritocco_sito_domanda', { p_lavoro_ad: ritocco.lavoro_ad, p_domanda: e.domanda });
        if (fatta.error) {
          logger.warn('[ritocco-del-sito] domanda non salvata', { sellerId: riga.seller_id, message: fatta.error.message });
          return scaduta ? await senzaModifica(MOTIVI.ritoccoNonArrivato, FRASI_RITOCCO.nonArrivato) : riga;
        }
        // `false`: il database rifiuta la seconda domanda (o il ritocco non è più in corso). Fine senza modifica.
        if (fatta.data !== true) return await senzaModifica(MOTIVI.ritoccoNonFatto, FRASI_RITOCCO.secondaDomanda);
        return await rileggi();
      }
      if (e.esito === 'seconda_domanda') return await senzaModifica(MOTIVI.ritoccoNonFatto, FRASI_RITOCCO.secondaDomanda);
      if (e.esito === 'fuori_tema') return await senzaModifica(MOTIVI.ritoccoNonFatto, e.messaggio);
      logger.warn('[ritocco-del-sito] il pezzo dell’AD non regge i controlli', { sellerId: riga.seller_id, lavoro, motivo: e.perIlTeam });
      return await senzaModifica(e.motivo, e.frase);
    }
    if (r.stato === 'errore') return await senzaModifica(MOTIVI.ritoccoNonArrivato, FRASI_RITOCCO.nonArrivato);
    if (scaduta) return await senzaModifica(MOTIVI.ritoccoNonArrivato, FRASI_RITOCCO.nonArrivato);
    return riga;
  } catch (e) {
    logger.warn('[ritocco-del-sito] esito non letto', { sellerId: riga.seller_id, errore: String(e) });
    if (!scaduta) return riga;
    try {
      return await senzaModifica(MOTIVI.ritoccoNonArrivato, FRASI_RITOCCO.nonArrivato);
    } catch {
      return riga;
    }
  }
}

// ———————————————————————————————— il lavoro per l'AD

const byte = (x: unknown) => Buffer.byteLength(JSON.stringify(x), 'utf8');

/**
 * Il lavoro del ritocco: il compito, lo schema del pezzo e i dati. `lavoroAd` è il codice di QUESTO giro (la domanda
 * e la risposta ne hanno uno a testa): come per il sito intero, `dati.lavoro_id` rende ogni richiesta nuova per la
 * memoria di «90 · Chiedi all'AD». Se non sta nei 60 KB si tolgono prima i campi della scheda, poi i prodotti.
 */
export async function lavoroDelRitocco(sellerId: string, riga: RigaSitoDalPulsante, pezzo: Pezzo, lavoroAd: string, chat: { chi: ChiScrive; testo: string }[], domandeFatte: number): Promise<Lavoro> {
  const c = riga.sito?.contenuto;
  if (!c) throw new Error('il sito online non ha un contenuto da ritoccare');
  const pubblici = await datiPubbliciDiUnNegozio(sellerId);
  if (!pubblici) throw new Error('i dati del negozio non si leggono');
  const v = pubblici.dati;
  const oggi = rispostaDalContenuto(c);
  const base = {
    lavoro_id: lavoroAd,
    locale: { nome: riga.nome_attivita.slice(0, 120), tipo: (pubblici.tipo ?? 'altro').slice(0, 120), citta: (pubblici.citta ?? 'Piacenza').slice(0, 60) },
    pezzo: { nome: PEZZI[pezzo].nome, chiavi: chiaviAdDelPezzo(pezzo), contenuto_di_oggi: Object.fromEntries(chiaviAdDelPezzo(pezzo).map((k) => [k, oggi[k]])) },
    chat: chat.map((m) => ({ chi: m.chi, testo: m.testo })),
    domande_gia_fatte: domandeFatte,
  };
  const schema = schemaDelRitocco(pezzo);
  const prove = [
    { descrizione: v.descrizione, prodotti: v.prodotti, prodotti_tipici: v.prodotti_tipici, campi_della_scheda: v.campi_della_scheda, punti_di_forza: v.punti_di_forza },
    { descrizione: v.descrizione, prodotti: v.prodotti, prodotti_tipici: v.prodotti_tipici, campi_della_scheda: {}, punti_di_forza: v.punti_di_forza },
    { descrizione: v.descrizione ? v.descrizione.slice(0, 400) : null, prodotti: v.prodotti.slice(0, 10), prodotti_tipici: [], campi_della_scheda: {}, punti_di_forza: [] },
  ];
  for (const dalla_vetrina of prove) {
    const dati = { ...base, dalla_vetrina };
    if (byte({ compito: COMPITO_RITOCCO_SITO, dati, schema }) <= TETTI_FLUSSO_14.richiesta) return { flusso: FLUSSO, compito: COMPITO_RITOCCO_SITO, schema, dati };
  }
  throw new Error('il lavoro del ritocco non sta nei 60 KB del flusso 14');
}

// ———————————————————————————————— le porte per la rotta

export type EsitoRitocco =
  | { esito: 'partito' | 'gia_in_corso'; stato: StatoDelRitocco }
  | { esito: 'tetto' | 'escluso' | 'non_valido'; messaggio: string }
  | { esito: 'non_partito' | 'spento' | 'guasto'; messaggio: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const comeId = (v: string) => (typeof v === 'string' ? v.trim().toLowerCase() : '');

/** Il messaggio del negozio: pulito, non vuoto, non oltre le 600 lettere. */
export function messaggioDelNegozio(t: unknown): { ok: true; testo: string } | { ok: false; messaggio: string } {
  const testo = typeof t === 'string' ? corto(t) : '';
  if (!testo) return { ok: false, messaggio: FRASI_RITOCCO.vuoto };
  if (testo.length > MESSAGGIO_MASSIMO) return { ok: false, messaggio: FRASI_RITOCCO.troppoLungo };
  return { ok: true, testo };
}

/** Un ritocco si guarda come aperto solo se la riga del sito è in corso con la sua stessa corsa. */
function statoVero(rit: RigaRitocco, riga: RigaSitoDalPulsante | null): StatoDelPezzo {
  const aperto = rit.stato === 'in_corso' || rit.stato === 'domanda';
  if (!aperto) return rit.stato;
  return riga && riga.sito_stato === 'in_corso' && riga.lavoro_sito === rit.lavoro ? rit.stato : 'chiuso';
}

/** Per quanto la chat di un ritocco finito resta a schermo: un'ora. Dopo, il riquadro torna alla scelta. */
export const CHAT_FINITA_VISIBILE_MS = 60 * 60_000;

/** I pezzi del sito online, col testo di oggi. Vuoto se online non c'è un sito con le pagine. */
function pezziDiOggi(riga: RigaSitoDalPulsante | null): StatoDelRitocco['pezzi'] {
  const c = riga?.sito && haLePagine(riga.sito) ? riga.sito.contenuto ?? null : null;
  return c ? pezziDelSito(riga?.sito?.fascia).map((p) => ({ pezzo: p, nome: PEZZI[p].nome, oggi: testoDiOggi(c, p) })) : [];
}

/**
 * Lo stato per la pagina: i pezzi del sito col testo di oggi, e l'ultimo ritocco se è aperto o finito da poco.
 * Ricollaudo dell'11/12 sera (grave): un guasto qualunque della lettura dei ritocchi diceva «ritocco spento», e la pagina
 * mandava il clic su «Rifai il sito» al sito intero, spendendo una pressione. Adesso solo la tabella che manca (prima
 * della 999zu) vuol dire spento, come in `ritoccoDellaCorsa`; ogni altro errore lancia: la rotta risponde 503 e la
 * pagina mostra «Riprova».
 */
export async function statoDelRitoccoDa(admin: SupabaseClient, sellerId: string, riga: RigaSitoDalPulsante | null, adesso = Date.now()): Promise<StatoDelRitocco> {
  const pezzi = pezziDiOggi(riga);
  const ultimo = await admin.from('ritocchi_sito_dal_pulsante').select(COLONNE_RITOCCO).eq('seller_id', sellerId).order('id', { ascending: false }).limit(1);
  if (ultimo.error) {
    if (tabellaNonAncoraCreata(ultimo.error)) return { tipo: 'ritocco', acceso: false, pezzi: [], corrente: null };
    throw new Error(ultimo.error.message);
  }
  const rit = Array.isArray(ultimo.data) ? ultimo.data[0] : null;
  let corrente: StatoDelRitocco['corrente'] = null;
  if (rigaRitoccoValida(rit) && comeId(rit.seller_id) === sellerId) {
    const stato = statoVero(rit, riga);
    const recente = adesso - Date.parse(rit.aggiornato_il) <= CHAT_FINITA_VISIBILE_MS;
    if (stato === 'in_corso' || stato === 'domanda' || recente) {
      corrente = { pezzo: rit.pezzo, nome: PEZZI[rit.pezzo].nome, stato, messaggi: await messaggiDel(admin, rit.id, sellerId) };
    }
  }
  return { tipo: 'ritocco', acceso: pezzi.length > 0, pezzi, corrente };
}

/**
 * Lo stato dopo una corsa già partita (o già in corso). Se la rilettura cade, il lavoro è comunque partito: non si dice
 * «guasto» (il negozio ripremerebbe) e non si dice «spento» (il clic andrebbe al sito intero). Il pulsante resta sul
 * ritocco; la chat torna alla lettura dopo.
 */
async function statoDopoLaCorsa(admin: SupabaseClient, sellerId: string, riga: RigaSitoDalPulsante | null, adesso: number): Promise<StatoDelRitocco> {
  try {
    return await statoDelRitoccoDa(admin, sellerId, riga, adesso);
  } catch (e) {
    logger.warn('[ritocco-del-sito] stato non riletto dopo la corsa', { sellerId, errore: String(e) });
    const pezzi = pezziDiOggi(riga);
    return { tipo: 'ritocco', acceso: pezzi.length > 0, pezzi, corrente: null };
  }
}

/** Lo stato del ritocco per la rotta (GET), dopo aver guardato se la corsa è tornata. `null` se non si legge. */
export async function statoDelRitocco(sellerIdGrezzo: string, adesso = Date.now()): Promise<StatoDelRitocco | null> {
  const sellerId = comeId(sellerIdGrezzo);
  if (!UUID.test(sellerId)) return null;
  try {
    const admin = getAdminSupabase();
    const letta = await rigaAggiornata(admin, sellerId, adesso);
    if ('guasto' in letta) return null;
    if (letta.spenta) return { tipo: 'ritocco', acceso: false, pezzi: [], corrente: null };
    return await statoDelRitoccoDa(admin, sellerId, letta.riga, adesso);
  } catch (e) {
    logger.warn('[ritocco-del-sito] stato non letto', { sellerId, errore: String(e) });
    return null;
  }
}

function contoDalDatabase(v: unknown) {
  const o = v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
  const n = (k: string) => (typeof o?.[k] === 'number' && Number.isFinite(o[k]) ? (o[k] as number) : null);
  return { usati: n('usati'), tetto: n('tetto'), oggiNegozio: n('oggi_negozio'), tettoNegozio: n('tetto_negozio_giorno') };
}

/** Manda il lavoro all'AD. Vero se n8n l'ha preso (o forse sì); falso se di sicuro no. Non lancia. */
async function manda(sellerId: string, riga: RigaSitoDalPulsante, pezzo: Pezzo, lavoroAd: string, chat: { chi: ChiScrive; testo: string }[], domande: number): Promise<{ partito: boolean; motivo: string }> {
  try {
    const job = await lavoroDelRitocco(sellerId, riga, pezzo, lavoroAd, chat, domande);
    if (!adCollegato()) {
      logger.error('[ritocco-del-sito] il collegamento con l’AD non è acceso (manca N8N_SCHEDA_SEGRETO)', { sellerId });
      return { partito: false, motivo: MOTIVI.ritoccoNostro };
    }
    const r = await avviaLavoro(lavoroAd, VENDITORE_DEL_PULSANTE, taglia(`Ritocco del sito · ${riga.nome_attivita}`, 120), { nome: riga.nome_attivita, lavoro: 'ritocco-del-sito', pezzo }, job);
    if (r.ok || r.forseArrivato) return { partito: true, motivo: '' };
    logger.warn('[ritocco-del-sito] n8n non ha preso il lavoro', { sellerId, errore: r.errore ?? null });
    return { partito: false, motivo: MOTIVI.ritoccoNonPartito };
  } catch (e) {
    logger.error('[ritocco-del-sito] lavoro non preparato', { sellerId, errore: String(e instanceof Error ? e.message : e) });
    return { partito: false, motivo: MOTIVI.ritoccoNostro };
  }
}

/**
 * Collaudo dell'11/12 (D2) — n8n di sicuro non ha preso il ritocco. `ritocco_sito_non_partito` (999zu) rimette la corsa
 * con la funzione della 999zt (la richiesta non conta da nessuna parte, una volta sola), chiude il ritocco e lascia la
 * frase dell'AD nella chat, nella stessa transazione: prima il ritocco restava «in corso» e la chat muta. Due tentativi;
 * se la funzione non risponde, almeno la corsa si rimette come per il sito intero. Vero se la corsa è rimessa.
 */
async function rimettiIlRitocco(admin: SupabaseClient, sellerId: string, lavoro: string, motivo: string): Promise<boolean> {
  for (let tentativo = 1; tentativo <= 2; tentativo += 1) {
    try {
      const r = await admin.rpc('ritocco_sito_non_partito', { p_lavoro: lavoro, p_motivo: motivo, p_messaggio: FRASI_RITOCCO.nonPartito });
      if (!r.error) return true;
      logger.warn('[ritocco-del-sito] ritocco non rimesso', { sellerId, lavoro, tentativo, message: r.error.message });
    } catch (e) {
      logger.warn('[ritocco-del-sito] ritocco non rimesso', { sellerId, lavoro, tentativo, errore: String(e) });
    }
  }
  return await rimettiLaCorsa(admin, sellerId, lavoro, motivo);
}

/**
 * Il negozio sceglie un pezzo e scrive cosa cambiare (la prima domanda l'ha fatta la pagina). Prende la corsa nel
 * database coi tetti del sito intero (`chiedi_ritocco_sito_dal_pulsante`, che usa `sito_dal_pulsante_prendi` della
 * 999zt) e scrive il ritocco e i due messaggi nella stessa transazione; poi manda il lavoro all'AD. Se n8n di sicuro
 * non l'ha preso, la corsa si rimette e non conta, come per il sito intero. Non lancia mai.
 */
export async function chiediRitocco(sellerIdGrezzo: string, pezzoGrezzo: unknown, messaggioGrezzo: unknown, adesso = Date.now()): Promise<EsitoRitocco> {
  const sellerId = comeId(sellerIdGrezzo);
  if (!UUID.test(sellerId)) return { esito: 'escluso', messaggio: MESSAGGI.soloNegozi };
  if (!eUnPezzo(pezzoGrezzo)) return { esito: 'non_valido', messaggio: FRASI_RITOCCO.pezzoNonCe };
  const pezzo = pezzoGrezzo;
  const m = messaggioDelNegozio(messaggioGrezzo);
  if (!m.ok) return { esito: 'non_valido', messaggio: m.messaggio };
  try {
    const admin = getAdminSupabase();
    const letta = await rigaAggiornata(admin, sellerId, adesso);
    if ('guasto' in letta) return { esito: 'guasto', messaggio: MESSAGGI.guasto };
    if (letta.spenta) return { esito: 'spento', messaggio: FRASI_RITOCCO.spento };
    const permesso = await puoPremere(admin, sellerId);
    if (permesso.esito !== 'ok') return { esito: permesso.esito === 'guasto' ? 'guasto' : 'escluso', messaggio: permesso.messaggio };
    const riga = letta.riga;
    if (!riga?.sito || !haLePagine(riga.sito) || !riga.sito.contenuto) return { esito: 'escluso', messaggio: FRASI_RITOCCO.senzaSito };
    if (!pezziDelSito(riga.sito.fascia).includes(pezzo)) return { esito: 'non_valido', messaggio: FRASI_RITOCCO.pezzoNonCe };

    const abbonato = permesso.abbonato;
    const lavoro = randomUUID();
    const domanda = PEZZI[pezzo].domanda;
    const presa = await admin.rpc('chiedi_ritocco_sito_dal_pulsante', {
      p_seller: sellerId, p_abbonato: abbonato, p_lavoro: lavoro, p_nome: riga.nome_attivita, p_fascia: fasciaDelPulsante(abbonato),
      p_pezzo: pezzo, p_domanda: domanda, p_messaggio: m.testo,
    });
    if (presa.error) {
      if (tabellaNonAncoraCreata(presa.error)) return { esito: 'spento', messaggio: FRASI_RITOCCO.spento };
      logger.warn('[ritocco-del-sito] corsa non presa', { sellerId, message: presa.error.message });
      return { esito: 'guasto', messaggio: MESSAGGI.guasto };
    }
    const esito = (presa.data as { esito?: unknown } | null)?.esito;
    const conto = contoDalDatabase(presa.data);
    if (esito === 'in_corso') return { esito: 'gia_in_corso', stato: await statoDopoLaCorsa(admin, sellerId, riga, adesso) };
    if (esito === 'senza_sito') return { esito: 'escluso', messaggio: FRASI_RITOCCO.senzaSito };
    if (esito === 'tetto_mese') {
      const tetto = conto.tetto ?? tettoDelMese(abbonato);
      return { esito: 'tetto', messaggio: tetto === null ? MESSAGGI.guasto : fraseTettoMese(conto.usati ?? tetto, tetto, abbonato) };
    }
    if (esito === 'tetto_negozio_giorno') return { esito: 'tetto', messaggio: fraseTettoNegozio(conto.oggiNegozio ?? conto.tettoNegozio ?? 3) };
    if (esito === 'tetto_giorno') return { esito: 'tetto', messaggio: OGGI_FINITO };
    if (esito !== 'presa') return { esito: 'guasto', messaggio: MESSAGGI.guasto };

    const chat = [{ chi: 'pagina' as const, testo: domanda }, { chi: 'negozio' as const, testo: m.testo }];
    const inviato = await manda(sellerId, riga, pezzo, lavoro, chat, 0);
    const inCorso: RigaSitoDalPulsante = { ...riga, sito_stato: 'in_corso', lavoro_sito: lavoro, sito_errore: null, aggiornato_il: new Date(adesso).toISOString() };
    if (inviato.partito) return { esito: 'partito', stato: await statoDopoLaCorsa(admin, sellerId, inCorso, adesso) };
    if (await rimettiIlRitocco(admin, sellerId, lavoro, inviato.motivo)) return { esito: 'non_partito', messaggio: inviato.motivo };
    logger.error('[ritocco-del-sito] corsa non rimessa: resta in corso fino ai 45 minuti', { sellerId, lavoro });
    return { esito: 'partito', stato: await statoDopoLaCorsa(admin, sellerId, inCorso, adesso) };
  } catch (e) {
    logger.warn('[ritocco-del-sito] ritocco non riuscito', { sellerId, errore: String(e) });
    return { esito: 'guasto', messaggio: MESSAGGI.guasto };
  }
}

/**
 * Il negozio risponde alla domanda dell'AD. Non è una pressione nuova: il database cambia solo il codice del lavoro
 * di adesso (`ritocco_sito_risposta`), e il conto resta quello della prima. Se n8n di sicuro non prende la risposta,
 * il ritocco finisce senza modifica e la pressione del mese torna. Non lancia mai.
 */
export async function rispondiAlRitocco(sellerIdGrezzo: string, messaggioGrezzo: unknown, adesso = Date.now()): Promise<EsitoRitocco> {
  const sellerId = comeId(sellerIdGrezzo);
  if (!UUID.test(sellerId)) return { esito: 'escluso', messaggio: MESSAGGI.soloNegozi };
  const m = messaggioDelNegozio(messaggioGrezzo);
  if (!m.ok) return { esito: 'non_valido', messaggio: m.messaggio };
  try {
    const admin = getAdminSupabase();
    const letta = await rigaAggiornata(admin, sellerId, adesso);
    if ('guasto' in letta) return { esito: 'guasto', messaggio: MESSAGGI.guasto };
    if (letta.spenta) return { esito: 'spento', messaggio: FRASI_RITOCCO.spento };
    const permesso = await puoPremere(admin, sellerId);
    if (permesso.esito !== 'ok') return { esito: permesso.esito === 'guasto' ? 'guasto' : 'escluso', messaggio: permesso.messaggio };
    const riga = letta.riga;
    if (!riga?.sito?.contenuto) return { esito: 'escluso', messaggio: FRASI_RITOCCO.senzaSito };

    const lavoroAd = randomUUID();
    const ripresa = await admin.rpc('ritocco_sito_risposta', { p_seller: sellerId, p_lavoro_ad: lavoroAd, p_testo: m.testo });
    if (ripresa.error) {
      if (tabellaNonAncoraCreata(ripresa.error)) return { esito: 'spento', messaggio: FRASI_RITOCCO.spento };
      logger.warn('[ritocco-del-sito] risposta non salvata', { sellerId, message: ripresa.error.message });
      return { esito: 'guasto', messaggio: MESSAGGI.guasto };
    }
    const d = (ripresa.data ?? {}) as { esito?: unknown; lavoro?: unknown; pezzo?: unknown; ritocco?: unknown };
    if (d.esito !== 'ripresa' || typeof d.lavoro !== 'string' || !eUnPezzo(d.pezzo) || typeof d.ritocco !== 'number') return { esito: 'escluso', messaggio: FRASI_RITOCCO.nessunaDomanda };

    const chat = (await messaggiDel(admin, d.ritocco, sellerId)).map((x) => ({ chi: x.chi, testo: x.testo }));
    const inviato = await manda(sellerId, riga, d.pezzo, lavoroAd, chat, 1);
    if (!inviato.partito) {
      // La pressione qui è già della prima domanda: il ritocco finisce senza modifica e la pressione del mese torna, ma
      // resta fra le 3 di oggi. Il motivo è quello del pezzo «non arrivato», non della corsa «non partita» (che non conta
      // da nessuna parte): per l'abbonato le due frasi finiscono in modo diverso (`motivoDaMostrare`).
      await admin.rpc('ritocco_sito_senza_modifica', { p_lavoro: d.lavoro, p_motivo: MOTIVI.ritoccoNonArrivato, p_messaggio: FRASI_RITOCCO.nonPartito });
      return { esito: 'non_partito', messaggio: MOTIVI.ritoccoNonArrivato };
    }
    const dopo = await rigaAggiornata(admin, sellerId, adesso);
    return { esito: 'partito', stato: await statoDopoLaCorsa(admin, sellerId, 'riga' in dopo ? dopo.riga : riga, adesso) };
  } catch (e) {
    logger.warn('[ritocco-del-sito] risposta non riuscita', { sellerId, errore: String(e) });
    return { esito: 'guasto', messaggio: MESSAGGI.guasto };
  }
}

