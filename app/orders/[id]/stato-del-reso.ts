/**
 * 1/11/2026 — LA RICHIESTA DI RESO NON SPARISCE.
 *
 * Il cliente inviava il reso, tornava sulla pagina dell'ordine e li' non c'era
 * traccia della richiesta: il pulsante «Richiedi reso» restava identico, e
 * l'invito era a ricompilare tutto per sentirsi dire dal server «esiste gia'».
 * Qui si decide cosa dire al posto del pulsante, guardando i resi dell'ordine.
 *
 * Gli stati «aperti» sono gli stessi che blocca il server
 * (app/api/returns/create/route.ts): finche' uno e' aperto, un secondo reso non parte.
 */
import { percheNonSiChiedeUnAltroReso } from '@/lib/ordini/un-altro-reso';

/** `order_item_id` assente (non letto) vale come reso dell'intero ordine: la lettura prudente. */
export type RigaReso = { id: string; status: string; created_at: string | null; order_item_id?: string | null };

const APERTI: Record<string, string> = {
  REQUESTED: 'Reso richiesto: il negozio deve ancora rispondere',
  APPROVED: 'Reso accettato dal negozio: riporta la merce',
  SHIPPED_BACK: 'Merce in viaggio verso il negozio',
  RECEIVED: 'Il negozio ha ricevuto la merce: rimborso in arrivo',
};

const CHIUSI: Record<string, string> = {
  REFUNDED: 'Reso rimborsato',
  REJECTED: 'Il negozio ha rifiutato il reso',
  CANCELED: 'Richiesta di reso annullata',
};

export type StatoDelReso = {
  /** La frase da mostrare al cliente. */
  testo: string;
  /** Vero se si puo' ancora chiedere un reso nuovo (nessuno aperto, nessuno gia' rimborsato). */
  sePuoChiederne: boolean;
  /** Vero se c'e' una richiesta aperta: la pagina porta alla richiesta, dove si puo' ritirare. */
  aperto: boolean;
};

/**
 * Il reso piu' recente decide cosa vede il cliente; nessun reso → `null` (si mostra il pulsante).
 *
 * 28/11/2026 (onda 3, R18-004) — «Se ne puo' chiedere un altro» lo decide la stessa regola della rotta
 * che crea il reso e del modulo (lib/ordini/un-altro-reso.ts): prima qui c'era una regola sua, e il
 * server ne usava un'altra. `pagamento` (payment_status dell'ordine), se chi chiama lo passa: un
 * ordine rimborsato per intero senza nessun reso (dall'amministrazione, da un reclamo) non offre
 * piu' «Richiedi reso».
 */
export function statoDelReso(resi: RigaReso[] | null | undefined, pagamento?: string | null): StatoDelReso | null {
  const elenco = resi ?? [];
  const aperto = elenco.find((r) => r.status in APERTI);
  if (aperto) return { testo: APERTI[aperto.status], sePuoChiederne: false, aperto: true };
  if (pagamento === 'REFUNDED') return { testo: 'Ordine già rimborsato per intero', sePuoChiederne: false, aperto: false };
  if (elenco.length === 0) return null;
  const ultimo = [...elenco].sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? ''))[0];
  const sePuoChiederne = percheNonSiChiedeUnAltroReso({ resi: elenco, pagamento }) === null;
  return { testo: CHIUSI[ultimo.status] ?? 'Richiesta di reso registrata', sePuoChiederne, aperto: false };
}
