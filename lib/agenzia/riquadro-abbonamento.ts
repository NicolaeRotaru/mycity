import { SERVIZI_AGENZIA, type Preventivo, type ServizioAgenzia } from './preventivo';
import { hrefServizio } from './indirizzi-servizi';

/**
 * IL RIQUADRO «ABBONAMENTO» NELLA DASHBOARD DEL NEGOZIO — 24/11/2026.
 *
 * Nicola: «la sezione abbonamento deve essere nella home page, nel dashboard del venditore, in cui
 * poi dentro ci sono tutti i bottoni che ti mandano ai servizi». Prende il posto del riquadro del
 * preventivo e dell'avviso della modalità demo. Cambia secondo lo stato:
 *  · `scegli`  — nessun abbonamento: primo blocco della pagina, le tre fasce in corto, «Scegli
 *    l'abbonamento» e i tre servizi. Se il negozio è in demo lo dice: «La tua vetrina non è ancora
 *    visibile sul marketplace». Se è già in vetrina senza abbonamento (i negozi approvati prima della
 *    modalità demo, migrazione 709) non lo dice, perché sarebbe falso;
 *  · `attivo`  — abbonamento pagato: un riquadro più piccolo, dopo i numeri del giorno;
 *  · `in_ritardo` — pagamento non riuscito (past_due): primo blocco, avviso giallo.
 *
 * Lo stato si legge dall'abbonamento dei servizi (`abbonamenti_servizi`, nel calcolo del server
 * /api/seller/preventivo) e da `negozio_in_vetrina` (migrazione 709). Qui solo decisioni, senza rete.
 */

export type StatoRiquadro =
  | { tipo: 'scegli'; vetrina: 'nascosta' | 'visibile' | 'sconosciuta' | 'fuori' }
  | { tipo: 'attivo'; fascia: NonNullable<Preventivo['attivo']>['fascia'] }
  | { tipo: 'in_ritardo'; fascia: NonNullable<Preventivo['attivo']>['fascia'] };

/**
 * R09-005 — `suMyCity` è la scelta del venditore (`su_mycity`, lib/agenzia/scelte-del-venditore.ts): `false` = ha scelto
 * solo i servizi, quindi la vetrina fuori dal marketplace è una sua scelta e non una vetrina «da mettere online».
 * Se manca (o è `null`) il comportamento è quello di sempre.
 */
export function statoRiquadro(attivo: Preventivo['attivo'], inVetrina: boolean | null | undefined, suMyCity?: boolean | null): StatoRiquadro {
  if (attivo?.stato === 'active') return { tipo: 'attivo', fascia: attivo.fascia };
  if (attivo?.stato === 'past_due') return { tipo: 'in_ritardo', fascia: attivo.fascia };
  if (suMyCity === false) return { tipo: 'scegli', vetrina: 'fuori' };
  return { tipo: 'scegli', vetrina: inVetrina === false ? 'nascosta' : inVetrina === true ? 'visibile' : 'sconosciuta' };
}

/** Il riquadro va in cima alla pagina, prima dei numeri, quando c'è qualcosa da fare. */
export const inCimaAllaPagina = (s: StatoRiquadro) => s.tipo !== 'attivo';

export const TESTI_RIQUADRO = {
  nascosta: 'La tua vetrina non è sul marketplace',
  // 4/12/2026 — Era «Scegli un abbonamento: appena è attivo, la tua vetrina va online»: un pedaggio, mentre stare su
  // MyCity è gratis (Nicola, 1/12, lib/agenzia/solo-mycity.ts). L'abbonamento si offre come servizio in più.
  // R09-005 — Chi ha scelto solo i servizi sta fuori dal marketplace per sua scelta: il testo non gli promette la
  // vetrina online, la offre «se vuoi» (stessa offerta per tutti, anche in `nascostoDettaglio`).
  nascostaSotto: 'Stare su MyCity è gratis, anche senza abbonamento: se vuoi la vetrina sul marketplace, scrivici dall’Aiuto e la mettiamo online. L’abbonamento è un servizio in più: foto e video, sito, social e analisi li facciamo noi.',
  // R09-005 — Chi ha scelto solo i servizi (`suMyCity === false`): titolo e offerta veri, senza «ancora».
  fuori: 'Hai scelto solo i servizi: la tua vetrina non è sul marketplace',
  fuoriSotto: 'Se cambi idea, scrivici dall’Aiuto e la mettiamo online: stare su MyCity è gratis. L’abbonamento è un servizio in più: foto e video, sito, social e analisi li facciamo noi.',
  aiuto: 'Scrivici dall’Aiuto',
  visibile: 'Scegli il tuo abbonamento ai servizi',
  visibileSotto: 'Foto e video, sito web, gestione dei social con Google Maps e analisi del business: li facciamo noi, tu resti al bancone.',
  pulsante: 'Scegli l’abbonamento',
  inRitardoSotto: 'Il pagamento di questo mese non è riuscito: scrivici dall’Aiuto e lo sistemiamo insieme.',
} as const;

export type PulsanteServizio = { id: ServizioAgenzia; href: string; perche: string };

/**
 * Le frasi per un servizio che dai dati risulta già a posto: niente «perché» inventato, si dice
 * solo quello che si sa.
 */
const GIA_A_POSTO: Record<ServizioAgenzia, string> = {
  foto_video: 'La tua vetrina ha già foto e video.',
  sito_web: 'Hai già un sito: lo possiamo rifare o tenere aggiornato.',
  social: 'Post e scheda Google: li prepariamo noi.',
  analisi: 'Ti diciamo cosa funziona e cosa migliorare.',
};

/** I pulsanti verso i servizi (quattro dal 24/11/2026, con l'analisi del business), ognuno col primo «perché» vero letto dalla vetrina. */
export function pulsantiServizi(
  righe: Preventivo['righe'] | null | undefined,
  /** Dove porta ogni servizio: la pagina del negozio, o quella del pannello demo del link col codice (25/11). */
  hrefDi: (id: ServizioAgenzia) => string = hrefServizio,
): PulsanteServizio[] {
  return SERVIZI_AGENZIA.map((id) => {
    const riga = righe?.find((r) => r.id === id);
    return { id, href: hrefDi(id), perche: riga?.perche[0] ?? GIA_A_POSTO[id] };
  });
}

/**
 * LA PILLOLA DEL CRUSCOTTO E LA RIGA DEL PROFILO — 4/12/2026.
 *
 * Dicevano «Negozio attivo» (e il Profilo «I tuoi prodotti sono visibili nel marketplace») guardando solo
 * l'approvazione, mentre il riquadro qui sopra, nello stesso schermo, diceva «La tua vetrina non è ancora visibile».
 * Ora leggono la stessa regola del riquadro, `negozio_in_vetrina`: «attivo» solo se il database mette il negozio in
 * vetrina. Se la domanda al database non ha risposto (`null`), si dice solo quello che si sa: approvato.
 */
export type StatoDelNegozio = {
  tipo: 'visibile' | 'nascosto' | 'approvato' | 'in_verifica' | 'solo_servizi';
  /** La scritta corta: la pillola del cruscotto e l'inizio della riga del Profilo. */
  etichetta: string;
  /** Il seguito, col motivo quando non si vede; `null` se non c'è niente di vero da aggiungere. */
  dettaglio: string | null;
};

export const TESTI_NEGOZIO = {
  visibile: 'Negozio attivo',
  visibileDettaglio: 'I tuoi prodotti sono visibili nel marketplace',
  nascosto: 'Approvato, non visibile sul marketplace',
  // R09-005 — Chi ha scelto solo i servizi (`suMyCity === false`).
  soloServizi: 'Approvato, solo servizi: non sei sul marketplace',
  soloServiziDettaglio: 'Hai scelto solo i servizi, quindi la tua vetrina non è sul marketplace. Se cambi idea, scrivici dall’Aiuto e la mettiamo online: stare su MyCity è gratis.',
  nascostoDettaglio: 'I clienti non vedono la tua vetrina né i tuoi prodotti. Stare su MyCity è gratis, anche senza abbonamento: se vuoi la vetrina sul marketplace, scrivici dall’Aiuto e la mettiamo online.',
  approvato: 'Negozio approvato',
  inVerifica: 'Negozio in verifica',
} as const;

export function statoDelNegozio(approvato: boolean, inVetrina: boolean | null | undefined, suMyCity?: boolean | null): StatoDelNegozio {
  if (!approvato) return { tipo: 'in_verifica', etichetta: TESTI_NEGOZIO.inVerifica, dettaglio: null };
  if (suMyCity === false) return { tipo: 'solo_servizi', etichetta: TESTI_NEGOZIO.soloServizi, dettaglio: TESTI_NEGOZIO.soloServiziDettaglio };
  if (inVetrina === true) return { tipo: 'visibile', etichetta: TESTI_NEGOZIO.visibile, dettaglio: TESTI_NEGOZIO.visibileDettaglio };
  if (inVetrina === false) return { tipo: 'nascosto', etichetta: TESTI_NEGOZIO.nascosto, dettaglio: TESTI_NEGOZIO.nascostoDettaglio };
  return { tipo: 'approvato', etichetta: TESTI_NEGOZIO.approvato, dettaglio: null };
}
