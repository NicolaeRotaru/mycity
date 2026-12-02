import { orariImpostati } from '@/lib/store-hours';

/**
 * 2/12/2026 — COSA MANCA PER UNA VETRINA COMPLETA, DETTO AL NEGOZIANTE.
 *
 * Nicola, 2/12: «occupati di tutto il filone». Nel database vero i negozi iscritti dagli agenti hanno solo
 * nome, tipo e indirizzo: nessuno ha orari, telefono o posizione sulla mappa. Senza orari la vetrina dice
 * «Chiuso ora» a ogni ora (lo fa oggi «PROVA - Raquel Cafè», l'unico approvato dei quattro); senza
 * posizione la cassa non misura la distanza e ogni ordine chiede a Nicola di guardarla a mano
 * (app/api/orders/cod/route.ts, `nonMisurati`); senza telefono il fattorino non sa chi chiamare.
 *
 * Senza questi dati la cassa serve lo stesso (store-hours: senza orari si accetta, senza posizione l'ordine passa
 * col controllo a mano): per questo la pagina dice «per una vetrina completa», non «per ordinare» (collaudo 2/12).
 * Un elenco vuoto vuol dire «per questi tre dati la vetrina è pronta». Non è una regola dell'approvazione:
 * quella resta in lib/admin/regole-approvazione.ts. Qui si dice solo al negoziante cosa scrivere.
 */
export type VetrinaDaControllare = {
  store_hours?: unknown;
  store_phone?: string | null;
  store_lat?: number | null;
  store_lng?: number | null;
};

const presente = (v: unknown) => typeof v === 'string' && v.trim().length > 0;
const numero = (v: unknown) => typeof v === 'number' && Number.isFinite(v);

export function cosaMancaAllaVetrina(p: VetrinaDaControllare): string[] {
  const manca: string[] = [];
  if (!orariImpostati(p.store_hours)) manca.push('gli orari di apertura');
  if (!presente(p.store_phone)) manca.push('il telefono');
  if (!numero(p.store_lat) || !numero(p.store_lng)) manca.push('la posizione sulla mappa');
  return manca;
}
