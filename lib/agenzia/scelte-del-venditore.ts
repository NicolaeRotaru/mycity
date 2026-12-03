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

export function cosaSceglieIlTitolare(v: ScelteDelVenditore): CosaSceglieIlTitolare {
  return {
    mycity: v.mycity === null,
    fascia: v.fascia === null,
    servizi: !v.servizi || v.servizi.length === 0,
    senzaAbbonamento: v.mycity === true && v.fascia === null,
  };
}

export const FASCIA_DEL_VENDITORE = 'L’abbonamento l’hai scelto col nostro venditore: da qui non si cambia. Se vuoi cambiarlo, scrivici.';
export const MYCITY_DEL_VENDITORE = 'Se stare su MyCity l’hai deciso col nostro venditore: da qui non si cambia. Se vuoi cambiarlo, scrivici.';
export const SERVIZI_DEL_VENDITORE = 'I servizi li hai scelti col nostro venditore: da qui non si cambiano. Se vuoi cambiarli, scrivici.';
export const SENZA_ABBONAMENTO_NON_PREVISTO = 'Questo link non prevede l’ingresso gratis: scegli uno dei tre abbonamenti.';

const stessiServizi = (a: readonly ServizioAgenzia[], b: readonly ServizioAgenzia[]) =>
  a.length === b.length && a.every((x) => b.includes(x));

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
  if (v.mycity !== null && t.mycity !== undefined && t.mycity !== v.mycity) return MYCITY_DEL_VENDITORE;
  if (t.fascia === null && !cosaSceglieIlTitolare(v).senzaAbbonamento) return SENZA_ABBONAMENTO_NON_PREVISTO;
  if (v.servizi && v.servizi.length > 0 && t.servizi !== undefined && !stessiServizi(t.servizi, v.servizi)) return SERVIZI_DEL_VENDITORE;
  return null;
}

/**
 * Su MyCity, alla fine: quello del venditore, se l'ha segnato; sennò quello del titolare. `null` = nessuno dei due l'ha
 * detto (pagina aperta prima di oggi su un preventivo vecchio): allora non si cambia niente, come prima.
 */
export function suMyCityAllaFine(v: ScelteDelVenditore, t: { mycity?: boolean }): boolean | null {
  return v.mycity ?? t.mycity ?? null;
}
