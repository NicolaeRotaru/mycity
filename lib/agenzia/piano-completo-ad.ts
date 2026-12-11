import { z } from 'zod';
import { FASCE } from '@/lib/agenti/fasce';
import type { Scheda } from '@/lib/agenti/scheda';
import type { Abbonamento } from './preventivo';
import { TIPI_CONTENUTO, type ContenutoDelPiano, type PianoDelMese } from './piano-del-primo-mese';
import { fraseMostrabile } from './rapporto';
import { haUnNomeDiPersona } from './nomi-di-persona';
import { PILASTRI, pilastriPerIlTipo } from './social-standard';
import type { TipoAttivita } from './tipi-attivita';

/**
 * Il nome del locale si toglie solo come parola intera («Bar» non toglie «Barbara Rossi»). Un nome di una sola parola
 * che è anche un nome di persona resta dov'è se toglierlo nasconderebbe un nome e cognome («Mario Bianchi» col locale
 * «Mario»), salvo che segua un tipo di locale («Gino Pizzeria»): lì è il nome dell'attività. Ogni volta che il nome
 * compare si guarda con le altre già tolte: «Gino Pizzeria apre alle sette, poi Gino Bianchi chiude» (locale «Gino»)
 * toglie il primo e lascia il secondo, che è una persona.
 */
const TIPI_DI_LOCALE = new Set(['pizzeria', 'ristorante', 'trattoria', 'osteria', 'bar', 'caffè', 'caffe', 'caffetteria', 'pasticceria', 'gelateria', 'panetteria', 'forneria', 'macelleria', 'salumeria', 'enoteca', 'hotel', 'locanda', 'bistrot', 'pub', 'birreria', 'rosticceria', 'tavola', 'cucina', 'locale']);
/** Solo come parola intera, per i controlli su gioco e tabacco. */
const togliNomeDelLocale = (testo: string, nome: string): string => (nome.length >= 2 ? testo.replace(new RegExp(`${nome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')}(?![\\p{L}\\p{N}])`, 'giu'), (m: string, i: number) => (/[\p{L}\p{N}]$/u.test(testo.slice(0, i)) ? m : ' ')) : testo);
function senzaNomeDelLocale(testo: string, nome: string): string {
  const n = nome.trim();
  if (n.length < 2) return testo;
  // Parola intera senza lookbehind (Safari vecchi): la lettera prima si guarda a mano.
  const daSolo = (i: number) => !/[\p{L}\p{N}]$/u.test(testo.slice(0, i));
  const re = new RegExp(`${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')}(?![\\p{L}\\p{N}])`, 'giu');
  if (/\s/.test(n) || !haUnNomeDiPersona(testo)) return testo.replace(re, (m: string, i: number) => (daSolo(i) ? ' il locale ' : m));
  const pezzi = [...testo.matchAll(re)].filter((m) => daSolo(m.index ?? 0));
  const togliendo = (resta: (k: number) => boolean) => {
    let fuori = '';
    let da = 0;
    pezzi.forEach((m, k) => {
      const i = m.index ?? 0;
      fuori += testo.slice(da, i) + (resta(k) ? m[0] : ' il locale ');
      da = i + m[0].length;
    });
    return fuori + testo.slice(da);
  };
  const conTutteTolte = togliendo(() => false);
  return togliendo((k) => {
    const m = pezzi[k];
    const dopo = /^\s+(\p{L}+)/u.exec(testo.slice((m.index ?? 0) + m[0].length))?.[1]?.toLowerCase();
    return !(dopo && TIPI_DI_LOCALE.has(dopo)) && haUnNomeDiPersona(togliendo((j) => j === k)) && !haUnNomeDiPersona(conTutteTolte);
  });
}

/**
 * IL PIANO COMPLETO, CHIESTO ALL'AD — 27/11/2026.
 *
 * Il piano che il sito mette subito nell'ordine di SDG (lib/agenzia/piano-del-primo-mese.ts) ha gli esempi per il
 * tipo di attività. Quello completo, nel formato del Caffè di Piacenza (eventi veri della città, didascalie
 * scritte per QUEL locale), lo scrive l'AD con la routine «90 · Chiedi all'AD», la stessa che scrive la scheda per
 * l'agente. La strada è il flusso n8n 14 «Scheda per il venditore» così com'è, senza toccarlo: il suo nodo
 * «Controlla il lavoro» accetta qualunque compito con dati e schema (letto dal flusso vivo il 27/11), e il 14b
 * restituisce il risultato per codice del lavoro (lib/agenti/n8n.ts → avviaLavoro e leggiLavoro).
 *
 * Il «venditore» di questi lavori è l'indirizzo di sistema di SDG (migrazione 707), non l'agente: così il piano
 * non finisce fra «Le tue ultime schede» di nessun agente, e quando torna si riconosce come un piano.
 *
 * Verso n8n vanno solo dati del locale che n8n ha già (nome, tipo, città, indirizzo pubblico, quello che l'AD
 * stesso ha scritto nella scheda dell'agente) più l'abbonamento, le quantità e il periodo. Mai l'email del
 * titolare, mai l'email dell'agente, mai l'ora della visita.
 */

/** L'email di sistema di SDG Agenzia (migrazione 707): il «venditore» dei lavori di piano. */
export const VENDITORE_DEI_PIANI = 'sdg.servizi@mycity-system.local';

/** I tetti del nodo «Controlla il lavoro» del flusso 14, letti dal flusso vivo il 27/11/2026. */
export const TETTI_FLUSSO_14 = { compito: 30_000, richiesta: 60_000, prima: 80_000 } as const;

export const COMPITO_PIANO = `Sei l'AD digitale di MyCity. SDG Agenzia (il partner di MyCity per siti, social, foto e video) ha un cliente nuovo: il titolare ha appena confermato l'abbonamento. Prepara il PIANO EDITORIALE DEL PRIMO MESE, pronto da lavorare per il team creativo. Il titolare lo vedrà come bozza nella sua pagina e lo confermerà con SDG alla prima visita.

IL FORMATO è quello del piano del Caffè di Piacenza, dicembre 2026: in testa cliente, abbonamento, canali e tono, hashtag fissi, cosa confermare prima di pubblicare; poi una riga per ogni contenuto con data, ora, tipo (Post, Carosello, Reel), tema, didascalia proposta, cosa riprendere, evento in città.
Esempio di una riga del Caffè: data 2026-12-05, ora 09:00, tipo Reel, tema «Sabato di mercato in Piazza Duomo», didascalia «Il sabato mattina Piazza Duomo si riempie di banchi e di voci. Il giro al mercato comincia (e finisce) con un caffè da noi. #Piacenza #CaffèDiPiacenza #PiazzaDuomo», cosa riprendere «Video verticale di 15-20 secondi, 5 clip da 3 secondi: banchi del mercato, gente che passa, porta del bar, cappuccino servito. Niente volti riconoscibili in primo piano», in città «Mercato del sabato mattina».

LO STANDARD è il piano social di SDG Agenzia (Nicola, 28/11/2026: «usalo come standard, personalizzato in base al cliente e all'abbonamento»): ogni contenuto appartiene a un «pilastro», scelto fra i cinque di «dati.pilastri» e scritto col nome esatto. Distribuisci i contenuti fra tutti e cinque, cuciti su QUESTO locale: il titolare vedrà quanta parte del mese va a ogni pilastro.

COSA HAI, in «dati»: il locale (nome, tipo, città, indirizzo), l'abbonamento con le QUANTITÀ, il PERIODO, quello che hai già scritto nella scheda per il venditore (cosa ha, cosa manca, reputazione, social, cosa faremo con questa fascia), e il piano di partenza del sito. Usali: non rifare la scheda.

LE QUANTITÀ SONO UN CONTRATTO: esattamente «contenuti» contenuti fra Post, Carosello e Reel, di cui esattamente «video» Reel. Non di più e non di meno: è quello che il titolare ha comprato. Nel Base nessun video. Le storie solo se «storie» è vero, con tipo «Storia», e non contano nei contenuti.

LE DATE stanno tutte dentro il periodo (dal, al compresi), al massimo un contenuto al giorno fra Post, Carosello e Reel. Le ore sono quelle in cui i clienti di quel tipo di locale guardano il telefono (un bar la mattina, un ristorante la sera).

GLI EVENTI IN CITTÀ: cerca gli eventi veri della città del locale nel periodo (mercati, feste, concerti, ricorrenze, eventi della parrocchia o del comune). Al massimo 4 ricerche. In «in_citta» metti l'evento di quel giorno o dei giorni vicini, e in «fonte_evento» l'indirizzo https dove l'hai letto; se non hai una fonte vera, null in tutti e due. Meglio vuoto che inventato.

LE REGOLE, che non si rompono mai:
- Prezzi, prodotti, orari e telefoni solo se li hai nei dati come confermati: mai inventati. Se un contenuto dipende da un'apertura o da un orario non confermato, scrivilo in «cosa_riprendere»: «da pubblicare solo se il titolare conferma …».
- Persone riconoscibili in foto e video solo col consenso scritto: dillo in «cosa_riprendere» quando servono.
- Niente gioco (Sisal, scommesse, gratta e vinci) né tabacco. Alcol raccontato in modo responsabile: niente inviti a bere tanto.
- Mai superlativi che non si possono provare («il migliore», «l'unico»). Niente recensioni comprate o scambiate con sconti.
- Musica dei reel solo con licenza per uso commerciale.
- Una proposta nuova (un menu, un evento, un buono) solo come idea: «se il titolare dice sì».
- Niente dati personali del titolare o dei clienti: solo i recapiti pubblici del locale.
- Gli hashtag fissi chiudono ogni didascalia.
- Nessuna frequenza per la scheda Google né altre promesse oltre «dati.abbonamento»: quello che la fascia dà lo dice il listino.

COME SCRIVERE: italiano semplice, frasi di al massimo 25 parole, il tono del locale. Didascalie di al massimo 400 caratteri. In «prima_di_pubblicare» le cose da confermare col titolare. In «note» al massimo 4 righe per il team (cosa preparare alla visita, cosa manca).

In «risultato» metti l'oggetto che rispetta lo schema.`;

const s = { type: 'string' } as const;
const sn = { type: ['string', 'null'] } as const;

export const SCHEMA_PIANO = {
  type: 'object',
  required: ['intestazione', 'contenuti', 'note'],
  properties: {
    intestazione: {
      type: 'object',
      required: ['canali_e_tono', 'hashtag', 'prima_di_pubblicare'],
      properties: { canali_e_tono: s, hashtag: s, prima_di_pubblicare: s },
    },
    contenuti: {
      type: 'array', maxItems: 40,
      items: {
        type: 'object',
        required: ['data', 'ora', 'tipo', 'tema', 'didascalia', 'cosa_riprendere', 'in_citta', 'fonte_evento'],
        properties: {
          data: { ...s, description: 'AAAA-MM-GG, dentro il periodo' },
          ora: { ...s, description: 'HH:MM' },
          tipo: { enum: [...TIPI_CONTENUTO] },
          tema: s, didascalia: s, cosa_riprendere: s, in_citta: sn, fonte_evento: sn,
          pilastro: { ...s, description: 'il nome esatto di uno dei pilastri in dati.pilastri' },
        },
      },
    },
    note: { type: 'array', items: s, maxItems: 4 },
  },
} as const;

/** Quello che il piano completo chiede alla scheda dell'agente: solo le parti scritte dall'AD sul locale. */
export function dallaSchedaDellAgente(scheda: Scheda | null, fascia: Abbonamento) {
  if (!scheda) return null;
  const corto = (v: string | null | undefined, max = 300) => (v ? v.slice(0, max) : null);
  const elenco = (v: string[] | undefined, quanti = 5) => (v ?? []).slice(0, quanti).map((x) => x.slice(0, 200));
  const su = scheda.su_misura?.[fascia];
  return {
    tipo: corto(scheda.tipo, 120),
    ha: elenco(scheda.ha),
    non_ha: elenco(scheda.non_ha),
    migliorare: elenco(scheda.migliorare, 4),
    potenziale: elenco(scheda.potenziale, 4),
    reputazione: { sintesi: corto(scheda.reputazione?.sintesi), positivi: elenco(scheda.reputazione?.positivi, 3), negativi: elenco(scheda.reputazione?.negativi, 3) },
    sito: { livello: scheda.sito?.livello ?? 'non visto', giudizio: corto(scheda.sito?.giudizio) },
    social: (scheda.social ?? []).slice(0, 3).map((x) => ({ canale: x.canale, stato: x.stato, livello: x.livello, giudizio: corto(x.giudizio, 200) })),
    con_questa_fascia: su ? { perche: corto(su.perche, 400), ...Object.fromEntries(Object.entries(su.servizi ?? {}).map(([k, v]) => [k, corto(v, 360)])) } : null,
  };
}

/** I dati per l'AD. Il piano di partenza resta fuori se il lavoro supererebbe il tetto della routine. */
export function datiPerIlPianoCompleto(input: {
  nome: string; tipo: string; citta: string; indirizzo: string | null; fascia: Abbonamento; piano: PianoDelMese; scheda: ReturnType<typeof dallaSchedaDellAgente>;
  /** 28/11/2026 — Il tipo dell'elenco (bar, ristorante…), per i pilastri dello standard; `tipo` può essere il testo della scheda. */
  tipoAttivita?: TipoAttivita | null;
}) {
  const f = FASCE[input.fascia];
  const dati = {
    locale: { nome: input.nome.slice(0, 120), tipo: input.tipo, citta: input.citta.slice(0, 60), indirizzo: input.indirizzo ? input.indirizzo.slice(0, 200) : null },
    abbonamento: { fascia: input.fascia, nome: f.nome, in_pratica: f.inPratica.piano, contenuti: f.post, video: f.video, storie: input.fascia === 'premium' },
    periodo: { dal: input.piano.periodo.dal, al: input.piano.periodo.al },
    hashtag_proposti: input.piano.intestazione.hashtag,
    pilastri: pilastriPerIlTipo(input.tipoAttivita ?? 'altro'),
    dalla_scheda_del_venditore: input.scheda,
    piano_di_partenza: input.piano.contenuti.map((c) => ({ data: c.data, ora: c.ora, tipo: c.tipo, tema: c.tema, didascalia: c.didascalia })),
  };
  const misura = (x: unknown) => JSON.stringify({ compito: COMPITO_PIANO, dati: x, schema: SCHEMA_PIANO }).length;
  if (misura(dati) <= TETTI_FLUSSO_14.richiesta) return dati;
  const senzaPartenza = { ...dati, piano_di_partenza: [] };
  if (misura(senzaPartenza) <= TETTI_FLUSSO_14.richiesta) return senzaPartenza;
  return { ...senzaPartenza, dalla_scheda_del_venditore: null };
}

// ———————————————————————————————— la risposta dell'AD, controllata

const senzaControllo = (t: string) => t.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
const testo = (max: number) => z.string().transform(senzaControllo).pipe(z.string().min(1).max(max));
// Collaudo 28/11/2026: un giorno vero, non solo nella forma. «2026-11-99» passava il confronto col periodo (si confronta
// come testo) e faceva crollare la pagina del titolare; «2026-11-31» si mostrava come «1 dicembre».
const giorno = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((g) => {
  const d = new Date(`${g}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === g;
}, 'giorno che non esiste');
const ora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const fonte = z.string().max(600).regex(/^https:\/\/[^\s"'<>]+$/);

const RispostaDellAd = z.object({
  intestazione: z.object({ canali_e_tono: testo(300), hashtag: testo(200), prima_di_pubblicare: testo(600) }),
  contenuti: z.array(z.object({
    data: giorno,
    ora,
    tipo: z.enum(TIPI_CONTENUTO),
    tema: testo(120),
    didascalia: testo(600),
    cosa_riprendere: testo(600),
    in_citta: z.union([testo(300), z.null()]),
    fonte_evento: z.union([fonte, z.null()]),
    // Collaudo 28/11/2026: il pilastro è facoltativo e serve solo a disegnare. Un valore storto (numero, testo lungo)
    // non deve far scartare il piano intero: si legge come testo, e se non è uno dei cinque si scarta solo lui.
    pilastro: z.unknown().optional().transform((v) => (typeof v === 'string' ? v.trim().slice(0, 80) : null)),
  })).min(1).max(40),
  note: z.array(testo(300)).max(4),
});

/** Perché una risposta dell'AD non entra nell'ordine, o il piano completo pronto da salvare. */
export type EsitoRisposta = { ok: true; piano: PianoDelMese } | { ok: false; motivo: string };

/**
 * Le regole che non si rompono: dentro il periodo, le quantità della fascia, niente gioco né tabacco. Il gioco e il
 * tabacco si cercano nei temi e nelle didascalie, senza gli hashtag e senza il nome del locale: un «Bar Tabacchi»
 * può chiamarsi così, ma non può pubblicizzare le sigarette.
 */
const VIETATI = /\b(sisal|scommess\w*|gratta e vinci|superenalotto|tabacc\w*|sigarett\w*|sigar[oi])\b/i;

/**
 * 5/12/2026 — «CANALI E TONO» SI CONFRONTA COL LISTINO.
 *
 * L'intestazione del piano la legge anche il titolare. La regola «nessuna frequenza per la scheda Google, niente oltre
 * l'abbonamento» stava solo nel compito dell'AD: «un post a settimana sulla scheda Google» arrivava anche a un cliente
 * Base. Adesso ogni frase di «canali e tono» si legge parola per parola (parole intere: «per Messina», «per messaggio»,
 * «a Mestre», «il quotidiano locale» non sono frequenze). Si toglie la frase che promette più post, video o storie
 * della fascia (a cifre o a parole; a settimana vale ×4, come nel listino «12 post al mese, 3 a settimana»; al giorno
 * ×28) o che lega una frequenza alla scheda Google (nel Premium, «curata ogni mese», al massimo una volta al mese).
 * Si toglie anche la frase che nomina video o storie in una fascia che non li ha, pure senza numero («Reel su
 * Instagram» nel Base). Se non resta nessuna frase, vale «canali e tono» del piano di partenza.
 */
type GenereDelContenuto = 'post' | 'video' | 'storie';
const A_PAROLE: Record<string, number> = {
  zero: 0, un: 1, uno: 1, una: 1, due: 2, tre: 3, quattro: 4, cinque: 5, sei: 6, sette: 7, otto: 8, nove: 9, dieci: 10, undici: 11,
  dodici: 12, tredici: 13, quattordici: 14, quindici: 15, sedici: 16, diciassette: 17, diciotto: 18, diciannove: 19, venti: 20,
  venticinque: 25, trenta: 30, quaranta: 40, cinquanta: 50, sessanta: 60, cento: 100,
};
const quanti = (w: string | undefined): number | undefined => (w === undefined ? undefined : /^\d+$/.test(w) ? Number(w) : A_PAROLE[w]);
const GENERI: Record<string, GenereDelContenuto> = {
  post: 'post', contenuto: 'post', contenuti: 'post', pubblicazione: 'post', pubblicazioni: 'post', carosello: 'post', caroselli: 'post',
  posts: 'post', volta: 'post', volte: 'post', video: 'video', videoclip: 'video', reel: 'video', reels: 'video', storia: 'storie', storie: 'storie', stories: 'storie', story: 'storie',
};
const NEGAZIONI = new Set(['senza', 'niente', 'non', 'nessun', 'nessuno', 'nessuna', 'né']);
const DI = new Set(['di', 'del', 'della', 'dello', 'dei', 'degli', 'delle']);
const CANALI = new Set(['instagram', 'facebook', 'tiktok', 'social', 'google', 'pubblichiamo', 'pubblicheremo', 'pubblicare', 'pubblicati', 'pubblicate']);
const VERSO = new Set(['su', 'sul', 'sulla', 'sullo', 'nel', 'nella', 'in', 'per', 'al', 'alla']);
const PRIMA_DI_GOOGLE = new Set(['il', 'lo', 'la', 'scheda', 'profilo', 'pagina', 'account', 'vostra', 'vostro', 'tua', 'tuo', 'sua', 'suo', 'business']);
// «chi vi cerca su Google»: parla di chi cerca, non di cosa si pubblica.
const CERCARE = /^(?:cerca|cercano|cercate|cerchi|cercare|trova|trovano|trovate|trovi|trovare|trovarvi|trovarti)$/;

// «Rispondiamo ai commenti su Instagram ogni giorno»: una frequenza che parla di risposte o di messaggi non è una promessa di post.
const INTERAZIONE = new Set(['commenti', 'commento', 'messaggi', 'messaggio', 'dm', 'direct', 'risposte', 'risposta', 'recensioni', 'recensione', 'domande', 'richieste', 'notifiche', 'chat']);
const RISPONDERE = /^(?:rispond\w*|controll\w*|moder\w*)$/;
// Collaudo 11/12/2026: «rispondiamo ai commenti e postiamo ogni giorno» passava. Sono parole di pubblicazione anche i
// verbi (postiamo, carichiamo, condividiamo, aggiorniamo) e le foto, non solo «post» e «pubblichiamo».
const PUBBLICAZIONE = /^(?:posts?|post(?:iamo|are|ato|ati|ate|eremo|ando)|pubblic\w*|carich\w*|caric[aoi]\w*|condivi[ds]\w*|aggiorn\w*|foto\w*|contenut\w*|reels?|videos?|videoclip|stori[ae]|stories|story|caroselli?|novità)$/;
const DI_PUBBLICAZIONE = (x: string): boolean => (GENERI[x] !== undefined && x !== 'volta' && x !== 'volte') || PUBBLICAZIONE.test(x);
// Fra un contenuto e il suo numero detto dopo: «I post sono 12 al mese», «Post su Instagram: 12 al mese».
const PONTE = /^(?::|sono|saranno|restano|diventano|su|sul|sulla|in|per|instagram|facebook|tiktok|social)$/;
const ALTRO_CANALE = /^(?:instagram|facebook|tiktok|social)$/;
// Le parole che possono stare fra la frequenza e la risposta: «rispondiamo ai messaggi su Facebook due volte al giorno».
const LEGAME = /^(?:a|ad|ai|agli|al|allo|alle|all|i|gli|il|lo|la|le|l|su|sul|sullo|sulla|sui|sugli|sulle|in|nel|nella|nei|nelle|di|del|della|dei|degli|delle|da|dal|dalla|dai|dalle|per|con|entro|anche|sempre|tutti|tutte|nostri|nostre|nostro|nostra|vostri|vostre|vostro|vostra|loro|clienti|instagram|facebook|tiktok|whatsapp|google|maps|social|scheda|profilo|pagina|account|volta|volte)$/;
/**
 * Vero se la frequenza dalla parola `da` alla parola `a` parla solo di risposte o di messaggi. Due condizioni:
 * - la risposta le sta accanto: fra la frequenza e «rispondiamo», «commenti», «messaggi»… ci sono solo articoli,
 *   preposizioni, canali e numeri («… e facciamo dirette ogni giorno» non è accanto ai commenti);
 * - in tutta la sua parte di frase (fino alla virgola), indietro e avanti, non c'è una parola di pubblicazione
 *   («postiamo», «foto», «Post e commenti», «… pubblichiamo su Instagram»). Ci si ferma solo a un'altra frequenza
 *   («Pubblichiamo 8 post al mese e rispondiamo…»: i post hanno la loro) e, indietro, al verbo che regge la risposta
 *   («… e rispondiamo ai commenti ogni giorno»).
 */
function soloDiRisposta(w: string[], da: number, a: number, altre: Array<{ da: number; a: number }>): boolean {
  const accanto = (passo: number) => {
    for (let j = passo < 0 ? da - 1 : a + 1; j >= 0 && j < w.length; j += passo) {
      if (INTERAZIONE.has(w[j]) || RISPONDERE.test(w[j])) return true;
      const fraDueCanali = w[j] === 'e' && [w[j - 1], w[j + 1]].every((x) => /^(?:instagram|facebook|tiktok|whatsapp|google)$/.test(x ?? '')); // «su Instagram e Facebook»
      if (!LEGAME.test(w[j]) && quanti(w[j]) === undefined && !fraDueCanali) return false;
    }
    return false;
  };
  if (!accanto(-1) && !accanto(1)) return false;
  let risposta = false;
  for (let j = da - 1; j >= 0 && w[j] !== ',' && !altre.some((q) => q.a === j); j--) {
    if (DI_PUBBLICAZIONE(w[j])) return false;
    if (RISPONDERE.test(w[j]) && risposta) break;
    if (INTERAZIONE.has(w[j])) risposta = true;
  }
  for (let j = a + 1; j < w.length && w[j] !== ',' && !altre.some((q) => q.da === j); j++) {
    if (DI_PUBBLICAZIONE(w[j])) return false;
  }
  return true;
}

// Collaudo 11/12/2026: le frequenze si scrivono anche abbreviate («3 post x settimana», «a sett.», «/week», «al dì»)
// e coi giorni della settimana («tutti i lunedì», «il lunedì»).
const PER_OGNI = ['a', 'alla', 'al', 'per', 'ogni', 'x', '/'];
const GIORNO_DELLA_SETTIMANA = /^(?:lunedì|martedì|mercoledì|giovedì|venerdì|sabato|sabati|domenica|domeniche)$/;

/** La frequenza che finisce alla parola `i`: quante volte al mese, e da che parola comincia. */
function frequenzaA(w: string[], i: number): { volte: number; da: number } | null {
  const [x, p, pp] = [w[i], w[i - 1], w[i - 2]];
  const ogniN = (unita: number) => { const n = quanti(p); return n !== undefined && n > 0 && pp === 'ogni' ? { volte: unita / n, da: i - 2 } : null; };
  const dopoUnaQuantita = (u: string | undefined) => !!u && (GENERI[u] !== undefined || quanti(u) !== undefined);
  switch (x) {
    case 'giorno': case 'dì': case 'day': return ['al', 'ogni', 'per', 'x', '/'].includes(p ?? '') ? { volte: 28, da: i - 1 } : null;
    case 'giorni': return p === 'i' && pp === 'tutti' ? { volte: 28, da: i - 2 } : ogniN(28);
    case 'alterni': return p === 'giorni' && pp === 'a' ? { volte: 14, da: i - 2 } : null;
    case 'settimana': case 'sett': case 'settim': case 'week': return PER_OGNI.includes(p ?? '') || (p === 'la' && dopoUnaQuantita(pp)) ? { volte: 4, da: i - 1 } : null;
    case 'settimane': return ogniN(4);
    case 'mese': case 'month': return PER_OGNI.includes(p ?? '') || (p === 'il' && dopoUnaQuantita(pp)) ? { volte: 1, da: i - 1 } : null;
    case 'mesi': return ogniN(1);
    case 'quotidiano': case 'quotidiana': return p && GENERI[p] ? { volte: 28, da: i } : null;
    default:
      if (GIORNO_DELLA_SETTIMANA.test(x) && p === 'ogni') return { volte: 4, da: i - 1 };
      // «pubblichiamo il lunedì», «un post il lunedì»; non «indichiamo che la domenica siamo chiusi».
      if (GIORNO_DELLA_SETTIMANA.test(x) && ['il', 'la'].includes(p ?? '') && !!pp && DI_PUBBLICAZIONE(pp)) return { volte: 4, da: i - 1 };
      if (GIORNO_DELLA_SETTIMANA.test(x) && ['i', 'le'].includes(p ?? '') && ['tutti', 'tutte'].includes(pp ?? '')) return { volte: 4, da: i - 2 };
      if (/^(?:settimanal[ei]|settimanalmente|weekly)$/.test(x)) return { volte: 4, da: i };
      if (/^quindicinal[ei]$/.test(x)) return { volte: 2, da: i };
      if (/^(?:mensil[ei]|mensilmente|monthly)$/.test(x)) return { volte: 1, da: i };
      if (/^(?:giornalier[oaie]|giornalmente|quotidianamente|quotidian[ie]|daily)$/.test(x)) return { volte: 28, da: i };
      return null;
  }
}

/** Vero se la frase promette più di quello che la fascia dà: una quantità oltre il listino o una frequenza per la scheda Google. */
function fraseFuoriListino(frase: string, fascia: Abbonamento): boolean {
  const f = FASCE[fascia];
  // Il «;» non chiude la frase («Sulla scheda Google; aggiornamenti settimanali»): vale come una virgola.
  const w = frase.toLowerCase().replace(/;/g, ',').match(/[\p{L}\p{N}]+|[,/:]/gu) ?? [];
  const virgolaFra = (a: number, b: number) => w.slice(Math.min(a, b), Math.max(a, b) + 1).includes(',');
  const parte = (i: number): [number, number] => {
    let s = i; while (s > 0 && w[s - 1] !== ',') s--;
    let e = i; while (e < w.length - 1 && w[e + 1] !== ',') e++;
    return [s, e];
  };
  // «Chi vi cerca su Google ogni giorno»: parla di chi cerca, non di cosa si pubblica.
  const cercata = (k: number) => {
    let j = k - 1;
    while (j >= 0 && k - j <= 3 && PRIMA_DI_GOOGLE.has(w[j])) j--;
    return j >= 0 && VERSO.has(w[j]) && (CERCARE.test(w[j - 1] ?? '') || CERCARE.test(w[j - 2] ?? ''));
  };
  const canale = (j: number) => CANALI.has(w[j]) && !(w[j] === 'google' && cercata(j));
  type Frequenza = { volte: number; da: number; a: number; usata: boolean };
  const frequenze: Frequenza[] = [];
  const tutte: Array<{ volte: number; da: number; a: number }> = [];
  w.forEach((_, i) => { const q = frequenzaA(w, i); if (q) tutte.push({ ...q, a: i }); });
  const diRisposta = (da: number, a: number) => soloDiRisposta(w, da, a, tutte.filter((q) => q.a < da || q.da > a));
  tutte.forEach((q) => { if (!diRisposta(q.da, q.a)) frequenze.push({ ...q, usata: false }); });
  let senzaNumero = false; // «Reel su Instagram», «Storie su Instagram» in un abbonamento che non li ha
  const cose: Array<{ genere: GenereDelContenuto; i: number; n: number | undefined; q: Frequenza | null; soloConFrequenza: boolean }> = [];
  w.forEach((x, i) => {
    const genere = GENERI[x];
    if (!genere || w.slice(Math.max(0, i - 3), i).some((y) => NEGAZIONI.has(y))) return;
    if (genere === 'storie' && DI.has(w[i + 1] ?? '') && !/^(?:instagram|facebook|tiktok)$/.test(w[i + 2] ?? '')) return; // «le storie del quartiere»: un racconto
    // Il numero può stare anche dopo: «Post 12 al mese», «I post sono 12 al mese», «Post al mese: 12», «Post su Instagram: 12».
    let n = quanti(w[i - 1]);
    if (n === undefined && x !== 'volta' && x !== 'volte') {
      for (let j = i + 1; j <= i + 4 && j < w.length && w[j] !== ','; j++) {
        if (tutte.some((q) => j >= q.da && j <= q.a)) continue; // «al mese», «mensili», «ogni sette giorni»
        if (quanti(w[j]) !== undefined) { n = quanti(w[j]); break; }
        if (!PONTE.test(w[j])) break;
      }
    }
    // Un contenuto che la fascia non ha, anche senza numero: «Instagram con i reel», «Storie su Instagram» nel Base.
    if (x !== 'storia' && ((genere === 'video' && f.video === 0) || (genere === 'storie' && fascia !== 'premium'))) senzaNumero = true;
    if (x === 'volta' || x === 'volte') { // «rispondiamo ai messaggi due volte al giorno»: le volte sono della frequenza che segue
      const sua = tutte.find((q) => q.da === i + 1);
      if (sua ? diRisposta(sua.da, sua.a) : diRisposta(i, i)) return;
    }
    if ((x === 'volta' || x === 'volte' || x === 'storia') && n === undefined) return; // «a volte», «la storia»
    cose.push({ genere, i, n, q: null, soloConFrequenza: x === 'storia' }); // «una storia» conta solo con «al giorno», «a settimana»…
  });
  // Ogni quantità prende la frequenza che la segue (o, se non c'è, quella che la precede), nella stessa parte di frase.
  cose.forEach((c, k) => {
    const prima = cose[k - 1], dopo = cose[k + 1];
    const q = frequenze.find((q) => !q.usata && q.da > c.i && q.da - c.i <= 6 && !virgolaFra(c.i, q.da) && (!dopo || q.da < dopo.i))
      ?? frequenze.find((q) => !q.usata && q.a < c.i && c.i - q.a <= 6 && !virgolaFra(q.a, c.i) && (!prima || q.da > prima.i));
    if (q) { q.usata = true; c.q = q; }
  });
  // «8 post e 5 video al mese»: il «al mese» vale per tutte e due.
  for (let k = cose.length - 2; k >= 0; k--) {
    const c = cose[k], dopo = cose[k + 1];
    const fra = w.slice(c.i + 1, dopo.n === undefined ? dopo.i : dopo.i - 1);
    if (!c.q && dopo.q && fra.every((x) => ['e', 'ed', 'più', 'di', 'cui'].includes(x))) c.q = dopo.q;
  }
  if (senzaNumero) return true;
  const oltre = (genere: GenereDelContenuto, alMese: number) => (genere === 'post' ? alMese > f.post : genere === 'video' ? alMese > f.video : fascia !== 'premium' && alMese > 0);
  if (cose.some((c) => (c.n !== undefined || c.q) && (c.q || !c.soloConFrequenza) && oltre(c.genere, (c.n ?? 1) * (c.q?.volte ?? 1)))) return true;
  // Una frequenza senza un contenuto davanti: «3 a settimana», «Instagram tutti i giorni». Conta se nella sua parte di
  // frase (fino alla virgola), a qualunque distanza, c'è un canale o una parola di pubblicazione: «Ogni giorno
  // rispondiamo ai commenti e pubblichiamo su Instagram».
  for (const q of frequenze.filter((x) => !x.usata)) {
    const n = quanti(w[q.da - 1]);
    const [s, e] = parte(q.da);
    const daPubblicare = w.slice(s, e + 1).some((x, k) => canale(s + k) || DI_PUBBLICAZIONE(x));
    if ((n !== undefined || daPubblicare) && oltre('post', (n ?? 1) * q.volte)) return true;
  }
  // La scheda Google: nessuna frequenza (nel Premium, al massimo una volta al mese).
  for (let k = 0; k < w.length; k++) {
    if (w[k] !== 'google' || cercata(k)) continue;
    let j = k - 1;
    while (j >= 0 && k - j <= 3 && PRIMA_DI_GOOGLE.has(w[j])) j--;
    const verso = j >= 0 && VERSO.has(w[j]);
    const [s, e] = parte(k);
    // Legata alla scheda: nella stessa parte di frase, oppure dopo, anche oltre una virgola e a qualunque distanza
    // («Sulla scheda Google, offerte nuove ogni settimana»), se fino alla fine della sua parte non arriva un altro canale
    // («…, su Instagram 3 post a settimana» è di Instagram).
    const legata = (da: number, a: number) => (da >= s && a <= e) || (da > e && !w.slice(k + 1, parte(da)[1] + 1).some((x) => ALTRO_CANALE.test(x)));
    const legate = [
      ...(verso ? frequenze.filter((q) => legata(q.da, q.a)) : []),
      ...frequenze.filter((q) => q.da > k && q.da - k <= 5 && !virgolaFra(k, q.da)),
    ];
    const conUnNumero = verso && cose.some((c) => c.n !== undefined && legata(c.i, c.i));
    if (fascia === 'premium' ? legate.some((q) => q.volte > 1) : legate.length > 0 || conUnNumero) return true;
  }
  return false;
}

/** «Canali e tono» senza le frasi fuori listino (vuoto se non ne resta nessuna). */
function canaliNelListino(t: string, fascia: Abbonamento): string {
  const frasi: string[] = [];
  let da = 0;
  // La frase finisce al punto, non al «;»; «a sett.» non chiude la frase.
  for (const m of t.matchAll(/[.!?]+(?=\s|$)/gi)) {
    if (/\bsett(?:im)?$/i.test(t.slice(0, m.index ?? 0))) continue; // senza lookbehind (Safari vecchi)
    const fine = (m.index ?? 0) + m[0].length;
    frasi.push(t.slice(da, fine));
    da = fine;
  }
  frasi.push(t.slice(da));
  return frasi.map((x) => x.trim()).filter((x) => x && !fraseFuoriListino(x, fascia)).join(' ').replace(/[;,]\s*$/, '').trim();
}

export function pianoDallaRisposta(grezza: unknown, partenza: PianoDelMese, fascia: Abbonamento): EsitoRisposta {
  const letta = RispostaDellAd.safeParse(grezza);
  if (!letta.success) return { ok: false, motivo: `il piano dell’AD non ha la forma giusta (${letta.error.issues[0]?.path.join('.') || 'risposta'})` };
  const r = letta.data;
  const { dal, al } = partenza.periodo;
  const f = FASCE[fascia];
  if (r.contenuti.some((c) => c.data < dal || c.data > al)) return { ok: false, motivo: 'il piano dell’AD ha date fuori dal periodo' };
  const feed = r.contenuti.filter((c) => c.tipo !== 'Storia');
  const reel = feed.filter((c) => c.tipo === 'Reel').length;
  if (feed.length !== f.post || reel !== f.video) {
    return { ok: false, motivo: `il piano dell’AD non rispetta le quantità del ${f.nome}: ${feed.length} contenuti e ${reel} video invece di ${f.post} e ${f.video}` };
  }
  if (fascia !== 'premium' && r.contenuti.some((c) => c.tipo === 'Storia')) return { ok: false, motivo: `il piano dell’AD mette le storie nel ${f.nome}, che non le comprende` };
  if (new Set(feed.map((c) => c.data)).size !== feed.length) return { ok: false, motivo: 'il piano dell’AD mette due contenuti nello stesso giorno' };
  const nome = partenza.intestazione.cliente.split(',')[0].trim().toLowerCase();
  const pulito = (t: string) => togliNomeDelLocale(t.replace(/#[\p{L}\p{N}_]+/gu, ' ').toLowerCase(), nome);
  if (r.contenuti.some((c) => VIETATI.test(pulito(`${c.tema} ${c.didascalia}`)))) return { ok: false, motivo: 'il piano dell’AD nomina gioco o tabacco, che non si pubblicizzano' };
  if (/@[a-z0-9-]+\.[a-z]{2,}/i.test(JSON.stringify(r))) return { ok: false, motivo: 'il piano dell’AD contiene un indirizzo email' };
  // Collaudo 28/11/2026 — Il piano dell'AD ora lo vede il titolare nella sua pagina (lib/agenzia/lavoro-dell-ordine.ts)
  // senza che SDG lo abbia controllato prima: passa dalle stesse regole del sito e dell'analisi dell'ordine (niente
  // prezzi, telefoni, indirizzi web, «@profili», voti o recensioni di Google, nomi di persona). Gli orari no: un
  // evento in città («dalle 8 alle 13») si può scrivere. Hashtag e nome del locale si tolgono prima del controllo.
  // Gli orari («alle 21.00») si tolgono prima: per la regola dei prezzi «21.00» sembra un prezzo. Nell'intestazione si
  // tolgono anche i profili del locale («@caffe_di_piacenza» in canali e tono): sono suoi, non persone citate.
  const mostrabile = (t: string | null, intestazione = false) => {
    let senza = (t ?? '').replace(/#[\p{L}\p{N}_]+/gu, ' ').replace(/\b\d{1,2}[.:]\d{2}\b/g, ' ');
    if (intestazione) senza = senza.replace(/[@＠][\p{L}\d_.]+/gu, ' ');
    const x = senzaNomeDelLocale(senza, nome).replace(/\s+/g, ' ').trim();
    return !x || (!!fraseMostrabile(x, 1, 10_000) && !haUnNomeDiPersona(x));
  };
  const daControllare = [...r.note, ...r.contenuti.flatMap((c) => [c.tema, c.didascalia, c.cosa_riprendere, c.in_citta])];
  const intestazione = [r.intestazione.canali_e_tono, r.intestazione.hashtag, r.intestazione.prima_di_pubblicare];
  if (!daControllare.every((t) => mostrabile(t)) || !intestazione.every((t) => mostrabile(t, true))) return { ok: false, motivo: 'il piano dell’AD ha un prezzo, un contatto, un indirizzo web, un nome di persona o un dato di Google' };

  const contenuti: ContenutoDelPiano[] = [...r.contenuti]
    .sort((a, b) => (a.data === b.data ? a.ora.localeCompare(b.ora) : a.data.localeCompare(b.data)))
    .map((c) => ({
      data: c.data, ora: c.ora, tipo: c.tipo, tema: c.tema, stato: 'Idea' as const,
      didascalia: c.didascalia, cosaRiprendere: c.cosa_riprendere,
      inCitta: c.fonte_evento ? c.in_citta : null, fonteEvento: c.in_citta ? c.fonte_evento : null,
      // Solo uno dei cinque pilastri dello standard: un nome diverso si scarta, e il pilastro si ricava dal tema.
      pilastro: PILASTRI.find((p) => p.toLowerCase() === (c.pilastro ?? '').toLowerCase()) ?? null,
    }));
  return {
    ok: true,
    piano: {
      origine: 'ad',
      periodo: partenza.periodo,
      intestazione: {
        cliente: partenza.intestazione.cliente,
        abbonamento: partenza.intestazione.abbonamento,
        canaliETono: canaliNelListino(r.intestazione.canali_e_tono, fascia) || partenza.intestazione.canaliETono,
        hashtag: r.intestazione.hashtag,
        primaDiPubblicare: r.intestazione.prima_di_pubblicare,
      },
      contenuti,
      note: r.note,
    },
  };
}
