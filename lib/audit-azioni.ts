/**
 * 16/10/2026 — LE AZIONI DEL REGISTRO E LE LORO ETICHETTE, IN UN POSTO SOLO.
 *
 * La pagina «Audit log» aveva la sua lista di etichette scritta a mano, e il
 * menu «Filtra per azione» nasceva da quella lista. Il lotto R33 ha aggiunto
 * 'order.cash_declared' — l'amministratore che registra i contanti al posto del
 * fattorino, un'operazione sui soldi — senza etichetta: il filtro non la offriva,
 * e la pagina legge solo le ultime 200 righe. Bastavano un paio di giornate di
 * modifiche ai prodotti ('product.update', anche lei mai entrata nella lista)
 * per far sparire la riga dalla vista, senza modo di ritrovarla dal pannello.
 *
 * Adesso il tipo delle azioni nasce dall'elenco qui sotto, e le etichette sono
 * un `Record` su quel tipo: un'azione nuova senza etichetta non compila, e il
 * filtro le offre tutte. Il file non importa niente: lo legge anche la pagina,
 * che gira nel browser.
 */
export const AZIONI_AUDIT = [
  'user.approve',
  'user.reject',
  'user.suspend',
  'user.reactivate',
  'user.delete',
  'user.archivia',
  'user.riapri',
  'product.create',
  'product.update',
  'product.hide',
  'product.show',
  'order.refund',
  'order.force_cancel',
  // R33 — l'amministratore registra i contanti dichiarati dal fattorino.
  'order.cash_declared',
  // La consegna chiusa a mano dallo staff (funzione del database): senza questa riga non aveva
  // etichetta e il filtro non la offriva.
  'order.delivery_closed_by_admin',
  'dispute.resolve_buyer',
  'dispute.resolve_seller',
  'dispute.reject',
  // Onda 3 (R06-004) — il reclamo dei contanti aperto dal sito al posto dell'annullo.
  'dispute.opened_by_site',
  // Onda 3 (R15-010) — il cambio di ruolo scritto dal grilletto del database (migrazione 999zc).
  'user.role_change',
  'coupon.create',
  'coupon.delete',
  'kyc.approve',
  'kyc.reject',
  // 5/11/2026 (S05) — guardare i dati personali non è approvarli: prima le letture
  // di codice fiscale e documenti finivano come 'kyc.approve'.
  'kyc.view',
  'kyc.upload',
  'kyc.submit',
  // 3/12/2026 — la partita IVA di un negozio scritta dallo staff, col titolare accanto all'appuntamento.
  'kyc.partita_iva',
  // 5/11/2026 (S05) — vetrina e contenuti: prima cambiavano senza lasciare traccia.
  'category.create',
  'category.update',
  'category.delete',
  'home.update',
  'branding.update',
  'cms.update',
  'daily_drop.create',
  'daily_drop.delete',
  'cod.remittance_confirm',
  // 5/12/2026 — le email a chi aspetta la cancellazione: il giro della notte segna qui ogni invio
  // (lib/privacy/avvisi-a-chi-aspetta.ts). Senza queste righe nel pannello comparivano col codice grezzo.
  'privacy.avviso_cancellazione.email_tentata',
  'privacy.avviso_cancellazione.email_partita',
  'privacy.avviso_cancellazione.email_fallita',
  // Onda 3 — il conto Stripe collegato di un account cancellato, da chiudere a mano (lib/account/cancellazione.ts):
  // senza etichetta non si poteva filtrare, e oltre le 200 righe più recenti spariva dalla vista.
  'account.cancellazione.conto_stripe_da_chiudere',
  // Onda 3 — ogni canale che ha portato l'esito di una segnalazione (app/api/segnalazioni/esito/comunica.ts).
  'segnalazione_esito_comunicato',
] as const;

export type AuditAction = (typeof AZIONI_AUDIT)[number];

export const ETICHETTE_AZIONI_AUDIT: Record<AuditAction, string> = {
  'user.approve': 'Utente approvato',
  'user.reject': 'Utente rifiutato',
  'user.suspend': 'Utente sospeso',
  'user.reactivate': 'Utente riattivato',
  'user.delete': 'Utente eliminato',
  'user.archivia': 'Attività archiviata',
  'user.riapri': 'Attività riaperta',
  'product.create': 'Prodotto creato',
  'product.update': 'Prodotto modificato',
  'product.hide': 'Prodotto nascosto',
  'product.show': 'Prodotto reso visibile',
  'order.refund': 'Ordine rimborsato',
  'order.force_cancel': 'Ordine cancellato (forzato)',
  'order.cash_declared': 'Contanti registrati al posto del fattorino',
  'order.delivery_closed_by_admin': 'Consegna chiusa dallo staff',
  'dispute.resolve_buyer': 'Reclamo risolto a favore del buyer',
  'dispute.resolve_seller': 'Reclamo risolto a favore del seller',
  'dispute.reject': 'Reclamo rifiutato',
  'dispute.opened_by_site': 'Reclamo dei contanti aperto dal sito',
  'user.role_change': 'Ruolo cambiato',
  'coupon.create': 'Coupon creato',
  'coupon.delete': 'Coupon eliminato',
  'kyc.approve': 'KYC approvato',
  'kyc.reject': 'KYC rifiutato',
  'kyc.view': 'Dati personali o documenti consultati',
  'kyc.upload': 'Documento d’identità caricato',
  'kyc.submit': 'Verifica d’identità inviata',
  'kyc.partita_iva': 'Partita IVA scritta dallo staff',
  'category.create': 'Categoria creata',
  'category.update': 'Categoria modificata',
  'category.delete': 'Categoria eliminata',
  'home.update': 'Home modificata',
  'branding.update': 'Aspetto del sito modificato',
  'cms.update': 'Pagina pubblicata',
  'daily_drop.create': 'Drop del giorno salvato',
  'daily_drop.delete': 'Drop del giorno eliminato',
  'cod.remittance_confirm': 'Rimessa contanti confermata',
  'privacy.avviso_cancellazione.email_tentata': 'Email sulla cancellazione: invio tentato',
  'privacy.avviso_cancellazione.email_partita': 'Email sulla cancellazione partita',
  'privacy.avviso_cancellazione.email_fallita': 'Email sulla cancellazione non partita',
  'account.cancellazione.conto_stripe_da_chiudere': 'Conto Stripe da chiudere (account cancellato)',
  'segnalazione_esito_comunicato': 'Esito della segnalazione comunicato',
};

/** L'etichetta di un'azione letta dal registro; un codice sconosciuto resta com'e'. */
export function etichettaAzioneAudit(azione: string): string {
  return (ETICHETTE_AZIONI_AUDIT as Record<string, string>)[azione] ?? azione;
}

/** Le scelte del menu «Filtra per azione»: tutte le azioni che il registro puo' contenere. */
export function opzioniFiltroAudit(): Array<{ valore: AuditAction; etichetta: string }> {
  return AZIONI_AUDIT.map((valore) => ({ valore, etichetta: ETICHETTE_AZIONI_AUDIT[valore] }));
}
