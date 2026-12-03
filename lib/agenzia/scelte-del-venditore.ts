import type { Abbonamento, ServizioAgenzia } from './preventivo';

/**
 * QUELLO CHE HA SCELTO IL VENDITORE, E QUELLO CHE RESTA AL TITOLARE — 2/12/2026.
 *
 * Nicola, 2/12, guardando il modulo del venditore e il link del preventivo: «si può selezionare MyCity o i servizi, ma
 * uno non esclude l'altro». Sono tre scelte indipendenti:
 *  · MyCity sì o no: il negozio sul marketplace, gratis, col 10% su quello che vende tramite MyCity;
 *  · l'abbonamento ai servizi: nessuno, Base, Business o Premium;
 *  · i servizi di cui ha bisogno, che valgono solo con un abbonamento.
 * Si può avere tutto, solo MyCity, o solo l'abbonamento (per esempio un'estetista che vuole sito e social e non vende).
 *
 * E sul link del titolare: «se il venditore non ha selezionato i servizi il cliente deve poterli selezionare», ma «non
 * deve poter cambiare ciò che ha scelto il venditore, può solo vedere». Quindi: quello che il venditore ha segnato, il
 * titolare lo vede e non lo tocca; quello che ha lasciato vuoto, lo sceglie il titolare.
 *
 * Una regola dell'1/12 resta: si entra senza abbonamento solo dove il venditore ha messo il negozio su MyCity senza
 * abbonamento (il link di un'iscrizione del modulo 12, senza venditore, propone sempre un abbonamento).
 *
 * 3/12/2026 verso le 08:30 — Nicola: «il cliente non può cambiare ciò che aveva selezionato il venditore». Il buco:
 * il «Solo MyCity» del venditore si salva come abbonamento vuoto, e il titolare dal link poteva aggiungere Base,
 * Business o Premium e i servizi. Ora MyCity sì senza abbonamento è una scelta del venditore come le altre: il titolare
 * la vede e non la cambia. Nel modulo del venditore la voce «Nessuno» ora lo dice: «solo MyCity: dal link il titolare
 * non lo aggiunge» (components/agenti/AggiungiAttivita.tsx; fino al 3/12 diceva «se vuole, lo sceglie dal link», collaudo
 * del 3/12). Un abbonamento, se lo vuole, il titolare lo sceglie dopo dalla sua pagina.
 *
 * Il controllo vero lo fa il server (`sceltaDelTitolareRifiutata`, nelle rotte del codice e della conferma): la pagina
 * mostra le stesse regole, ma un browser può mandare quello che vuole. Questo file si usa anche nel browser.
 */

/** Cosa ha segnato il venditore. `null` = lasciato vuoto: lo sceglie il titolare. */
export type ScelteDelVenditore = {
  /** Sì / no su MyCity; `null` per i preventivi nati prima del 2/12 o dal modulo 12. */
  mycity: boolean | null;
  fascia: Abbonamento | null;
  /** `null` o vuoto: nessun servizio segnato. */
  servizi: readonly ServizioAgenzia[] | null;
};

/**
 * Quello che il venditore ha segnato sul preventivo col link (lib/agenzia/preventivo-col-codice.ts): la fascia, i
 * servizi, e su MyCity (`suMyCity`; assente vale `soloMyCity`, il segno dell'1/12).
 */
export function scelteDelVenditore(p: {
  fasciaScelta: Abbonamento | null;
  serviziScelti?: readonly ServizioAgenzia[] | null;
  soloMyCity?: boolean;
  suMyCity?: boolean | null;
}): ScelteDelVenditore {
  return {
    mycity: p.suMyCity !== undefined ? p.suMyCity : p.soloMyCity ? true : null,
    fascia: p.fasciaScelta,
    servizi: p.serviziScelti ?? null,
  };
}

/** Quello che il titolare può ancora scegliere dal link. */
export type CosaSceglieIlTitolare = {
  mycity: boolean;
  fascia: boolean;
  servizi: boolean;
  /** Può scegliere «nessun abbonamento»: solo se il venditore l'ha messo su MyCity senza abbonamento. */
  senzaAbbonamento: boolean;
};

/** Il venditore ha messo il negozio su MyCity senza abbonamento («Solo MyCity»): anche questa è una scelta sua. */
export const soloMyCityDelVenditore = (v: ScelteDelVenditore): boolean => v.mycity === true && v.fascia === null;

export function cosaSceglieIlTitolare(v: ScelteDelVenditore): CosaSceglieIlTitolare {
  const soloMyCity = soloMyCityDelVenditore(v);
  return {
    mycity: v.mycity === null,
    fascia: v.fascia === null && !soloMyCity,
    // Senza abbonamento i servizi non ci sono: con «Solo MyCity» non si scelgono.
    servizi: !soloMyCity && (!v.servizi || v.servizi.length === 0),
    senzaAbbonamento: soloMyCity,
  };
}

export const FASCIA_DEL_VENDITORE = 'L’abbonamento l’hai scelto col nostro venditore: da qui non si cambia. Se vuoi cambiarlo, scrivici.';
/** Neutra: il «sì» può venire anche da un negozio già online prima della modalità demo, senza venditore (collaudo 2/12). */
export const MYCITY_DEL_VENDITORE = 'Se stare su MyCity è già deciso: da qui non si cambia. Se vuoi cambiarlo, scrivici.';
export const SERVIZI_DEL_VENDITORE = 'I servizi li hai scelti col nostro venditore: da qui non si cambiano. Se vuoi cambiarli, scrivici.';
export const SOLO_MYCITY_DEL_VENDITORE = 'Col nostro venditore hai scelto MyCity senza abbonamento: da qui non si aggiunge. Se lo vuoi, lo scegli dalla tua pagina dopo essere entrato.';
export const SENZA_ABBONAMENTO_NON_PREVISTO = 'Questo link non prevede l’ingresso gratis: scegli uno dei tre abbonamenti.';
export const MYCITY_NON_LETTO = 'Non riesco a leggere la tua scheda in questo momento: riprova tra un minuto.';
export const MYCITY_NON_SI_TOGLIE_ANCORA = 'Per ora MyCity non si può togliere da qui: scrivici e lo facciamo noi.';

/**
 * Gli stessi servizi, come insiemi: l'ordine e i doppioni non contano, perché chi scrive toglie i doppioni. Il collaudo
 * del 2/12 l'ha visto: contando i doppioni, `['social','social']` passava al posto di sito e social.
 */
const stessiServizi = (a: readonly ServizioAgenzia[], b: readonly ServizioAgenzia[]) => {
  const x = new Set(a);
  const y = new Set(b);
  return x.size === y.size && [...x].every((s) => y.has(s));
};

/**
 * La scelta mandata dal titolare rispetta quella del venditore? `null` se sì, altrimenti il messaggio da mostrargli.
 * `mycity` o `servizi` assenti (pagina aperta prima di oggi, o il passo del codice che i servizi non li manda) non si
 * controllano: valgono quelli del venditore, e chi chiama li prende da lui (`sceltaFinale`).
 */
export function sceltaDelTitolareRifiutata(
  v: ScelteDelVenditore,
  t: { fascia: Abbonamento | null; mycity?: boolean; servizi?: readonly ServizioAgenzia[] },
): string | null {
  if (v.fascia !== null && t.fascia !== v.fascia) return FASCIA_DEL_VENDITORE;
  if (soloMyCityDelVenditore(v) && t.fascia !== null) return SOLO_MYCITY_DEL_VENDITORE;
  if (v.mycity !== null && t.mycity !== undefined && t.mycity !== v.mycity) return MYCITY_DEL_VENDITORE;
  if (t.fascia === null && !cosaSceglieIlTitolare(v).senzaAbbonamento) return SENZA_ABBONAMENTO_NON_PREVISTO;
  if (v.servizi && v.servizi.length > 0 && t.servizi !== undefined && !stessiServizi(t.servizi, v.servizi)) return SERVIZI_DEL_VENDITORE;
  return null;
}

/**
 * Il «su MyCity» mandato dal titolare si può prendere? Due casi che `sceltaDelTitolareRifiutata` non vede (collaudo del
 * 2/12): il profilo non si è letto (allora il `null` non vuol dire «lo sceglie il titolare»), o manca la colonna della
 * 999zm (allora il «no» non si può scrivere, e accettarlo vorrebbe dire metterlo in vetrina lo stesso). `mycity` assente:
 * niente da controllare.
 */
export function mycityNonAccettabile(
  p: { mycityNonLetto?: boolean; senzaColonnaMyCity?: boolean; fasciaScelta?: Abbonamento | null },
  mycity: boolean | undefined,
  /** L'abbonamento mandato dal titolare (`null` = nessuno); assente: non si controlla. */
  fasciaDelTitolare?: Abbonamento | null,
): string | null {
  // 3/12 (collaudo) — Profilo non letto e nessun abbonamento del venditore: potrebbe essere un suo «Solo MyCity», che il
  // `null` letto non mostra. Un abbonamento aggiunto dal titolare aspetta che il profilo si legga, anche senza `mycity`.
  if (p.mycityNonLetto && (p.fasciaScelta ?? null) === null && fasciaDelTitolare !== undefined && fasciaDelTitolare !== null) return MYCITY_NON_LETTO;
  if (mycity === undefined) return null;
  if (p.mycityNonLetto) return MYCITY_NON_LETTO;
  if (mycity === false && p.senzaColonnaMyCity) return MYCITY_NON_SI_TOGLIE_ANCORA;
  return null;
}

/**
 * Su MyCity, alla fine: quello del venditore, se l'ha segnato; sennò quello del titolare. `null` = nessuno dei due l'ha
 * detto (pagina aperta prima di oggi su un preventivo vecchio): allora non si cambia niente, come prima.
 */
export function suMyCityAllaFine(v: ScelteDelVenditore, t: { mycity?: boolean }): boolean | null {
  return v.mycity ?? t.mycity ?? null;
}
