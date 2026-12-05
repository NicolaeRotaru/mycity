import { AI_NEGOZI_ACCESA, SCHEDA_DALLA_FOTO_ACCESA } from '@/lib/funzioni-al-lancio';

/**
 * 5/12/2026 — «SCRIVI LA SCHEDA DALLA FOTO» HA UN INTERRUTTORE SUO.
 *
 * Fino a oggi la lettura da foto stava sotto AI_NEGOZI_ACCESA, insieme a
 * Copilot, chat e catalogo in blocco: per accenderne una bisognava accenderle
 * tutte. Nicola ha scelto di accendere prima solo questa. La lettura da foto è
 * attiva se è acceso il suo interruttore, oppure quello di tutti gli strumenti
 * (che la comprende, come prima).
 *
 * Una casa sola per la regola, letta dalle pagine, dalle rotte e dal client
 * del modello: la stessa domanda non deve avere due risposte.
 */
export const SCHEDA_DALLA_FOTO_ATTIVA: boolean = SCHEDA_DALLA_FOTO_ACCESA || AI_NEGOZI_ACCESA;

/** Il nome dello strumento, come lo passano le rotte a runMessage. */
export const STRUMENTO_SCHEDA_DALLA_FOTO = 'scheda-dalla-foto' as const;
