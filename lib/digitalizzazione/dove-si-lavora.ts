import { PERCORSO_ABBONAMENTO } from '@/lib/agenzia/indirizzi-servizi';
import type { StatoVoce, Voce } from './dodici-voci';

/**
 * DOVE SI LAVORA OGNI VOCE, NEL PANNELLO DEL NEGOZIO — 4/12/2026, notte.
 *
 * Nicola: «crea anche tutte le pagine dentro la pagina del venditore». La scelta firmata: una pagina
 * «Le 12 voci» con una scheda per voce, e pagine nuove solo dove mancano. CONTESTO_BUSINESS.md mette
 * «dodici funzioni insieme» fra le cose da non costruire: le voci che hanno già una pagina (Clienti,
 * Andamento, Prodotti, I tuoi canali, l'abbonamento) mandano lì; le tre che non l'avevano ne hanno una
 * nuova (I tuoi numeri, Vendite al banco, Persone del negozio).
 *
 * Una voce che arriva con un abbonamento manda agli abbonamenti, qualunque sia la sua pagina.
 */

export const PERCORSO_DODICI_VOCI = '/seller/dodici-voci';
export const PERCORSO_NUMERI = '/seller/numeri';
export const PERCORSO_VENDITE_AL_BANCO = '/seller/vendite-al-banco';
export const PERCORSO_PERSONE = '/seller/persone';
const CANALI = '/seller/profile#i-tuoi-canali';

export type DoveSiLavora = { href: string; testo: string };

const DOVE: Record<Voce, DoveSiLavora | null> = {
  sito: { href: CANALI, testo: 'Scrivi l’indirizzo del tuo sito' },
  social: { href: CANALI, testo: 'Scrivi i tuoi profili social' },
  servizio_pagato: { href: PERCORSO_ABBONAMENTO, testo: 'Apri la pagina dell’abbonamento' },
  vendite_privati: { href: PERCORSO_NUMERI, testo: 'Apri i tuoi numeri' },
  analisi: { href: '/seller/analytics', testo: 'Apri l’Andamento' },
  // «Apri», non «Scrivi»: chi l'incasso l'ha già scritto non deve riscriverlo (terzo collaudo, 4/12 notte).
  vendite_un_percento: { href: PERCORSO_NUMERI, testo: 'Apri i tuoi numeri' },
  clienti: { href: '/seller/customers', testo: 'Apri i tuoi clienti' },
  gestionale: { href: PERCORSO_VENDITE_AL_BANCO, testo: 'Apri le vendite al banco' },
  scheda_dalla_foto: { href: '/seller/products', testo: 'Apri i tuoi prodotti' },
  servizio_pagato_avanzato: { href: PERCORSO_ABBONAMENTO, testo: 'Apri la pagina dell’abbonamento' },
  collaboratori: { href: PERCORSO_PERSONE, testo: 'Apri le persone del negozio' },
  linea: { href: PERCORSO_NUMERI, testo: 'Scrivi quanto va la tua linea' },
};

/** Dove si lavora una voce. `null` quando non c'è niente da fare nel pannello (la voce non è ancora su MyCity). */
export function doveSiLavora(voce: Voce, stato: StatoVoce): DoveSiLavora | null {
  if (stato === 'con_abbonamento') return { href: PERCORSO_ABBONAMENTO, testo: 'Guarda gli abbonamenti' };
  // La scheda dalla foto spenta al lancio non ha una pagina dove usarla.
  if (voce === 'scheda_dalla_foto' && stato === 'non_ancora') return null;
  // Chi non ha ancora venduto non muove la voce scrivendo l'incasso: la muove il primo ordine
  // (secondo collaudo, 4/12 notte). «Guarda il tuo abbonamento» lo leggeva anche chi non ne ha uno.
  if (voce === 'vendite_privati' && stato === 'a_meta') return { href: '/seller/products', testo: 'Apri i tuoi prodotti' };
  return DOVE[voce];
}
