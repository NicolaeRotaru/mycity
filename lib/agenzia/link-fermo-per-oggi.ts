import { logger } from '@/lib/logger';
import { notifyAdmins } from '@/lib/stripe/webhook/comune';
import { giornoPiacenza } from '@/lib/tempo-piacenza';
import { indirizzoContatto } from '@/lib/contatti-pubblici';

/**
 * Onda 3, R03-011 — Quello che legge chi trova il link fermo. Il tetto per link vale per chiunque abbia il
 * link: chi lo consuma ferma anche il titolare vero, che prima leggeva solo «Troppe richieste. Riprova tra
 * 86400s.». Adesso legge che il link si riapre domani e a chi scrivere se gli serve prima (e Nicola ha già
 * l'avviso). Come riaprirlo prima, o un tetto per email, lo decide Nicola.
 */
export function messaggioDelLinkFermo(tetto: TettoDelLink): string {
  const perche = tetto === 'codici' ? 'sono stati chiesti troppi codici' : 'ci sono stati troppi tentativi di conferma';
  return `Per oggi su questo link ${perche}: si riapre domani. Se sei il titolare e ti serve prima, scrivici a ${indirizzoContatto('info')}.`;
}

/**
 * 28/11/2026 (onda 3, R03-010 · R03-011) — IL LINK DEL PREVENTIVO FERMO PER OGGI LO SA NICOLA.
 *
 * Le rotte del link (app/api/preventivo/[codice]/codice e /accetta) hanno un tetto al giorno per link:
 * 15 email di codici e 30 tentativi di conferma. Arrivato al tetto il link si ferma fino a domani, ma
 * nessuno lo sapeva: chi prova a indovinare il codice restava nascosto, e il titolare vero, bloccato da
 * chi aveva il link, leggeva solo «troppe richieste».
 *
 * Al primo rifiuto per il tetto del giorno parte un avviso agli amministratori, una volta per link,
 * per tetto e per giorno (ora di Piacenza): nella stessa giornata i rifiuti dopo il primo non ne
 * scrivono altri. Nell'avviso c'è solo l'inizio del codice: il codice intero è la chiave del link.
 * Non lancia mai: chi chiama risponde comunque col rifiuto.
 */
export type TettoDelLink = 'codici' | 'conferme';

const COSA: Record<TettoDelLink, string> = {
  codici: 'le 15 email di codici al giorno',
  conferme: 'i 30 tentativi di conferma al giorno',
};

export async function avvisaDelLinkFermoPerOggi(codice: string, tetto: TettoDelLink, adesso: Date = new Date()): Promise<void> {
  const giorno = giornoPiacenza(adesso);
  const inizio = codice.slice(0, 6);
  try {
    await notifyAdmins(
      '🔒 Link del preventivo fermo fino a domani',
      `Il link del preventivo che comincia con «${inizio}» ha raggiunto ${COSA[tetto]}: fino a domani non accetta più ` +
        'richieste. Può essere qualcuno che prova a indovinare il codice, oppure il titolare che non riesce a confermare: ' +
        'se è lui, sentilo e, se serve, mandagli un preventivo nuovo.',
      '/admin/preventivi',
      { unaVoltaPer: `preventivo-fermo:${tetto}:${codice}:${giorno}` },
    );
  } catch (err) {
    logger.error('[preventivo-codice] avviso del link fermo non partito', { inizio, tetto, err: String(err) });
  }
}
