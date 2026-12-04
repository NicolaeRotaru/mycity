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

/** Gli stessi limiti dei vincoli della tabella (migrations/999zq): quello che passa qui, entra là. */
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
 * `vendite_online_dell_anno()` (migrations/999zq). Il conto lo fa il database, per difetto: solo
 * ordini pagati per intero e senza contestazioni, meno rimborsi, spedizione e quota di consegna.
 * Qui si controlla solo che il numero sia un numero: altrimenti `null`, «non lo so».
 *
 * 4/12/2026, sera (collaudo) — Prima il conto partiva da `numeri_del_negozio` (migrazione 126), che
 * somma per intero anche gli ordini rimborsati in parte e le contestazioni perse: un negozio passava
 * da 2 a 4 punti con un ordine da 1.000 euro rimborsato per 900. Il commento diceva «mai più alto
 * del vero», ed era falso.
 */
export function venditeOnlineDellAnnoCents(valore: unknown): number | null {
  const n = typeof valore === 'string' && /^\d+$/.test(valore) ? Number(valore) : valore;
  if (typeof n !== 'number' || !Number.isFinite(n)) return null;
  return Math.max(0, Math.floor(n));
}

const UN_ANNO_MS = 365 * 24 * 60 * 60 * 1000;

/** L'ultimo uso è dentro l'ultimo anno? Una data mancante o storta: no. */
export function usataNellUltimoAnno(ultimoUso: string | null | undefined, adesso: Date = new Date()): boolean {
  if (!ultimoUso) return false;
  const t = new Date(ultimoUso).getTime();
  return Number.isFinite(t) && adesso.getTime() - t <= UN_ANNO_MS;
}

/**
 * Il giorno di Piacenza di N giorni fa, «aaaa-mm-gg». Si parte dal giorno di oggi a Piacenza e si
 * contano giorni di calendario: secondo collaudo, 4/12 notte — prima si toglievano N×24 ore, e con
 * l'ora legale, alle 00:30 del 30/3, «ieri» risultava il 28/3.
 */
export function giornoDiPiacenza(giorniFa: number, adesso: Date = new Date()): string {
  const oggi = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Europe/Rome' }).format(adesso);
  const [a, m, g] = oggi.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, g - giorniFa)).toISOString().slice(0, 10);
}
