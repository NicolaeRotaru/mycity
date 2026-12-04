/**
 * LE VENDITE AL BANCO: I CONTI PURI — 4/12/2026, notte (pagina app/seller/vendite-al-banco).
 *
 * Il negozio scrive a mano quanto ha incassato al banco in un giorno (migrations/999zq,
 * `vendite_al_banco`, origine «a_mano»). Qui ci sono i controlli che non toccano il database, con gli
 * stessi limiti della tabella: quello che passa qui, entra là.
 */

/** Il tetto della tabella: 100 milioni di euro in un giorno, in centesimi. */
export const TETTO_INCASSO_CENTS = 10_000_000_000;
export const TETTO_SCONTRINI = 100_000;

/**
 * Gli euro scritti nel campo, in centesimi. «450», «450,50», «1.250,5», «450.50» → 45000, 45050,
 * 125050, 45050. Il punto seguito da tre cifre è il separatore delle migliaia («1.250» è 1250 euro);
 * seguito da una o due cifre apre i centesimi. Vuoto → null; illeggibile o oltre il tetto → undefined.
 */
export function centesimiDalCampo(testo: string): number | null | undefined {
  const t = testo.replace(/[\s '€]/g, '');
  if (t === '') return null;
  const m = /^(\d{1,3}(?:\.\d{3})+|\d+)(?:[.,](\d{1,2}))?$/.exec(t);
  if (!m) return undefined;
  const cents = Number(m[1].replace(/\./g, '')) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  return Number.isSafeInteger(cents) && cents <= TETTO_INCASSO_CENTS ? cents : undefined;
}

/**
 * Gli scontrini: intero da 0 a 100.000. Vuoto → null; altrimenti undefined. Il punto vale solo come
 * separatore delle migliaia (seguito da tre cifre): «7.5» non diventa più 75 (secondo collaudo, 4/12).
 */
export function scontriniDalCampo(testo: string): number | null | undefined {
  const t = testo.replace(/[\s\u00a0]/g, '');
  if (t === '') return null;
  if (!/^(\d{1,3}(?:\.\d{3})+|\d+)$/.test(t)) return undefined;
  const n = Number(t.replace(/\./g, ''));
  return n <= TETTO_SCONTRINI ? n : undefined;
}

/** Il giorno si può scrivere? Dal 2020 a oggi (oggi di Piacenza), nel formato «aaaa-mm-gg». */
export function giornoScrivibile(giorno: string, oggi: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(giorno)) return false;
  const d = new Date(`${giorno}T12:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== giorno) return false;
  return giorno >= '2020-01-01' && giorno <= oggi;
}

/** 45050 → «450,50 €». */
export function euroDaCentesimi(cents: number): string {
  return new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' }).format(cents / 100);
}

/** «2026-12-04» → «ven 4 dic». */
export function giornoLeggibile(giorno: string): string {
  const d = new Date(`${giorno}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return giorno;
  return new Intl.DateTimeFormat('it-IT', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(d);
}
