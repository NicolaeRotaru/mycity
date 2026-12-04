/**
 * LE FONDAMENTA DELLE UNDICI VOCI: I CONTI PURI — 4/12/2026.
 *
 * Nicola: «di tutte e undici (le basi)… le fondamenta in verità». Qui ci sono i conti che non
 * toccano il database: il controllo dei numeri che il negozio scrive, le vendite online dell'anno
 * contate per difetto, «usata nell'ultimo anno». La lettura vera sta in leggi-fondamenta.ts, la
 * regola delle voci in dodici-voci.ts.
 */

export type NumeriDichiarati = {
  incassoAnnuoEuro: number | null;
  lineaMbps: number | null;
  personeCheLavorano: number | null;
};

/** Gli stessi limiti dei vincoli della tabella (migrations/999zp): quello che passa qui, entra là. */
export const LIMITI_NUMERI: Record<keyof NumeriDichiarati, { min: number; max: number; nome: string }> = {
  incassoAnnuoEuro: { min: 1, max: 100_000_000, nome: 'L’incasso dell’anno' },
  lineaMbps: { min: 1, max: 100_000, nome: 'La velocità della linea' },
  personeCheLavorano: { min: 1, max: 10_000, nome: 'Le persone che lavorano' },
};

export type EsitoNumeri = { ok: true; numeri: NumeriDichiarati } | { ok: false; errori: Partial<Record<keyof NumeriDichiarati, string>> };

/**
 * Il corpo che arriva dal modulo. Vuoto (null, assente, stringa vuota) vuol dire «non lo dico»: è
 * permesso, e toglie il numero di prima. Un numero deve essere intero e dentro i limiti.
 */
export function controllaNumeriDichiarati(corpo: unknown): EsitoNumeri {
  const c = (corpo && typeof corpo === 'object' ? corpo : {}) as Record<string, unknown>;
  const numeri: NumeriDichiarati = { incassoAnnuoEuro: null, lineaMbps: null, personeCheLavorano: null };
  const errori: Partial<Record<keyof NumeriDichiarati, string>> = {};
  for (const chiave of Object.keys(LIMITI_NUMERI) as Array<keyof NumeriDichiarati>) {
    const v = c[chiave];
    if (v === null || v === undefined || v === '') continue;
    const { min, max, nome } = LIMITI_NUMERI[chiave];
    if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
      errori[chiave] = `${nome} va scritto come numero intero, da ${min} a ${max.toLocaleString('it-IT')}.`;
      continue;
    }
    numeri[chiave] = v;
  }
  return Object.keys(errori).length > 0 ? { ok: false, errori } : { ok: true, numeri };
}

/**
 * Le vendite dell'ultimo anno su MyCity, in centesimi, dalla funzione del database
 * `numeri_del_negozio(p_giorni => 365)` (migrations/126). Si conta per difetto: dall'incasso del periodo
 * si tolgono spedizioni e quote di consegna di SEMPRE (la funzione non le dà per periodo), che sono
 * soldi del fattorino e della piattaforma. Così il numero può essere più basso del vero, mai più alto:
 * un punto regalato a un negozio che lo allega a una domanda di contributo è una bugia scritta da noi.
 * Se i numeri non arrivano, `null`.
 */
export function venditeOnlineDellAnnoCents(numeri: unknown): number | null {
  const n = (numeri && typeof numeri === 'object' ? numeri : null) as Record<string, unknown> | null;
  const periodo = n?.incasso_nel_periodo_cents;
  if (typeof periodo !== 'number' || !Number.isFinite(periodo)) return null;
  const nonDelNegozio = typeof n?.non_del_negozio_cents === 'number' && Number.isFinite(n.non_del_negozio_cents) ? n.non_del_negozio_cents : 0;
  return Math.max(0, Math.round(periodo - Math.max(0, nonDelNegozio)));
}

const UN_ANNO_MS = 365 * 24 * 60 * 60 * 1000;

/** L'ultimo uso è dentro l'ultimo anno? Una data mancante o storta: no. */
export function usataNellUltimoAnno(ultimoUso: string | null | undefined, adesso: Date = new Date()): boolean {
  if (!ultimoUso) return false;
  const t = new Date(ultimoUso).getTime();
  return Number.isFinite(t) && adesso.getTime() - t <= UN_ANNO_MS;
}

/** Il giorno di Piacenza di N giorni fa, «aaaa-mm-gg». */
export function giornoDiPiacenza(giorniFa: number, adesso: Date = new Date()): string {
  const d = new Date(adesso.getTime() - giorniFa * 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Europe/Rome' }).format(d);
}
