/**
 * LE PERSONE DEL NEGOZIO: I CONTROLLI PURI — 4/12/2026, notte (pagina app/seller/persone).
 *
 * Il titolare scrive le email di chi lavora con lui (migrations/999zq, `collaboratori_del_negozio`).
 * Scelta firmata da Nicola la stessa notte: per ora è un elenco. Nessuno riceve un'email e nessuno
 * entra nel pannello: farli entrare vuol dire decidere cosa possono vedere (ordini, clienti, incassi)
 * e cambiare le regole di accesso di molte tabelle, ed è un lavoro a parte.
 */

/** Il tetto del database: 20 righe per negozio, archiviate comprese (non si cancella niente). */
export const TETTO_INVITI = 20;

export type StatoPersona = 'invitato' | 'attivo' | 'archiviato';

/** Com'è scritta nella tabella: minuscola e senza spazi ai lati (il vincolo lo pretende). */
export function emailPulita(testo: string): string {
  return testo.trim().toLowerCase();
}

/** Una forma minima, la stessa che controlla il database, più un punto nel dominio. */
export function emailValida(email: string): boolean {
  return email.length >= 3 && email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

/** Il messaggio per il titolare, dall'errore del database. */
export function messaggioErroreInvito(errore: { code?: string | null; message?: string | null } | null | undefined): string {
  const testo = String(errore?.message ?? '');
  if (errore?.code === '23505') return 'Questa email l’hai già scritta.';
  if (/al massimo 20 inviti/.test(testo)) return `Hai già ${TETTO_INVITI} persone nell’elenco, archiviate comprese: è il massimo.`;
  if (errore?.code === '23514') return 'Questa email non sembra scritta bene.';
  if (errore?.code === '42501') return 'Solo il titolare del negozio può scrivere l’elenco.';
  return 'Non sono riuscito a salvare. Riprova fra poco.';
}

export const ETICHETTA_STATO: Record<StatoPersona, string> = {
  invitato: 'Nell’elenco',
  attivo: 'Entra nel pannello',
  archiviato: 'Archiviata',
};
