import { linkWhatsApp } from '@/lib/contatto-whatsapp';

/**
 * UN ABBONAMENTO SOLO, NEL MINIMO — 07/12/2026.
 *
 * Il 06/12 alle 23:05 Nicola ha firmato il listino nuovo: la versione gratis per sempre e UN solo
 * abbonamento da 100 € al mese, col primo mese gratis. Base, Business e Premium non si vendono più.
 * Il 07/12 alle 12:40: «Cambia il minimo indispensabile, poi il 9 si fa il resto».
 *
 * Il venditore vedeva ancora tre card (Base 100 €, il primo mese 50 €; Business 200 €; Premium 300 €)
 * e un bottone per sceglierne una. La cassa e il database conoscono ancora quelle tre fasce: se il
 * venditore ne sceglieva una da solo, il sistema registrava un prezzo diverso da quello scritto nella
 * card nuova. Una promessa falsa. Quindi, fino al lavoro del 9/12 (prezzi nel database, cassa,
 * preventivi), l'abbonamento si attiva scrivendo su WhatsApp e lo attiva Nicola a mano.
 *
 * Il prezzo qui è scritto a mano di proposito, ed è l'unico punto: il 9/12 lo sostituisce la
 * lettura dal listino nuovo. Prova: tests/unit/un-abbonamento-solo-nel-pannello.test.tsx
 */
export const ABBONAMENTO_UNICO = 'Abbonamento: 100 € al mese, il primo mese gratis';

/** La riga che dice che non serve pagare per stare su MyCity coi servizi. */
export const RIGA_VERSIONE_GRATIS = 'C’è anche la versione gratis, per sempre, con un limite al mese.';

/** Come si attiva oggi: a mano, da Nicola. Il pagamento online è spento (lib/agenzia/pagamento-servizi.ts). */
export const COME_SI_ATTIVA = 'Per attivarlo scrivici su WhatsApp: lo attiviamo noi.';

export const TESTO_BOTTONE_WHATSAPP = 'Scrivici su WhatsApp per attivarlo';
export const TESTO_BOTTONE_AIUTO = 'Scrivici dall’Aiuto per attivarlo';

/**
 * Il nome che il preventivo mette quando il negozio non l'ha ancora scritto (lib/agenzia/preventivo.ts,
 * `costruisciPreventivo`): non è un nome, e nel messaggio non si spaccia per tale.
 */
const NOME_DI_RIPIEGO = 'La tua attività';

/** Il messaggio già scritto che parte su WhatsApp: col nome dell'attività, se c'è davvero. */
export function messaggioPerAttivare(attivita?: string | null): string {
  const scritto = (attivita ?? '').trim();
  const nome = scritto === NOME_DI_RIPIEGO ? '' : scritto;
  return nome
    ? `Ciao, sono ${nome}: vorrei attivare l’abbonamento MyCity da 100 € al mese.`
    : 'Ciao, vorrei attivare l’abbonamento MyCity da 100 € al mese.';
}

/**
 * Dove porta il bottone. Col numero WhatsApp vero, a WhatsApp col messaggio pronto; senza numero
 * (variabile vuota o segnaposto), alla pagina Aiuto del pannello: mai un link che porta nel vuoto.
 */
export function bottonePerAttivare(
  numero: string | null | undefined,
  attivita?: string | null,
): { href: string; testo: string; esterno: boolean } {
  const wa = linkWhatsApp(numero, messaggioPerAttivare(attivita));
  return wa
    ? { href: wa, testo: TESTO_BOTTONE_WHATSAPP, esterno: true }
    : { href: '/seller/help', testo: TESTO_BOTTONE_AIUTO, esterno: false };
}
