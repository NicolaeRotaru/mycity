import { logger } from '@/lib/logger';
import type { EsitoFlusso } from './flusso-n8n';

/**
 * L'AVVISO A n8n QUANDO UN'ATTIVITÀ SI ARCHIVIA O SI RIAPRE — 29/11/2026.
 *
 * Nicola, 29/11: un'attività che non diventa cliente si archivia, non si cancella. Fuori dal sito il
 * suo lavoro vive in n8n: la riga nel foglio «Social Clienti», il Calendario dei contenuti, la cartella
 * su Drive. Il flusso n8n «32 · Archivia cliente» riceve questo avviso e spegne (o riaccende) quelle
 * cose senza cancellare niente: sposta la cartella in «Archivio clienti», segna la riga, mette in pausa
 * i contenuti non ancora usciti.
 *
 * Stesso stampo del preventivo (`flusso-n8n.ts`): SPENTO finché Nicola non mette
 * `N8N_ARCHIVIO_WEBHOOK_URL` nelle variabili di Vercel; solo https; il segreto nell'intestazione
 * `x-mycity-segreto` (`N8N_ARCHIVIO_SEGRETO`, o se manca `N8N_NUOVO_CLIENTE_SEGRETO`: il flusso 32 usa la stessa
 * credenziale del 26). L'indirizzo lo sceglie Nicola, non chi
 * usa il sito: per questo non passa dal controllo anti-SSRF degli indirizzi scritti dagli utenti.
 *
 * Non blocca MAI l'archiviazione: se n8n non risponde in 5 secondi, o risponde male, l'attività è
 * archiviata lo stesso nel sito e il log dice cosa non è partito («spento» o «fallito»).
 *
 * Nessun dato del titolare nel messaggio: l'id MyCity, il nome dell'attività, il motivo e la nota bastano
 * al flusso per trovare la riga (per id o per chiave).
 */

const ATTESA_MASSIMA_MS = 5_000;

export type AvvisoArchivio = {
  tipo: 'archivia' | 'riapri';
  idAttivita: string;
  nomeAttivita: string | null;
  motivo?: string | null;
  nota?: string | null;
};

export async function avvisaArchivioN8n(avviso: AvvisoArchivio, fetchFn: typeof fetch = fetch): Promise<EsitoFlusso> {
  const indirizzo = process.env.N8N_ARCHIVIO_WEBHOOK_URL?.trim();
  if (!indirizzo) {
    logger.info('[archivio] avviso a n8n spento: manca N8N_ARCHIVIO_WEBHOOK_URL', { tipo: avviso.tipo, idAttivita: avviso.idAttivita });
    return 'spento';
  }
  if (!/^https:\/\//i.test(indirizzo)) {
    logger.warn('[archivio] N8N_ARCHIVIO_WEBHOOK_URL non è https: l\'avviso non parte');
    return 'fallito';
  }
  // Il flusso 32 usa la stessa credenziale del 26 («MyCity - Segreto nuovo cliente»): se il segreto
  // dell'archivio non c'è, vale quello del nuovo cliente, già nelle variabili di Vercel.
  const segreto = process.env.N8N_ARCHIVIO_SEGRETO?.trim() || process.env.N8N_NUOVO_CLIENTE_SEGRETO?.trim();
  try {
    const risposta = await fetchFn(indirizzo, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(segreto ? { 'x-mycity-segreto': segreto } : {}),
      },
      body: JSON.stringify({
        tipo: avviso.tipo,
        attivita: { id: avviso.idAttivita, nome: avviso.nomeAttivita },
        motivo: avviso.motivo ?? null,
        nota: avviso.nota ?? null,
        il: new Date().toISOString(),
      }),
      signal: AbortSignal.timeout(ATTESA_MASSIMA_MS),
    });
    if (!risposta.ok) {
      logger.warn('[archivio] il flusso n8n ha risposto male', { tipo: avviso.tipo, idAttivita: avviso.idAttivita, status: risposta.status });
      return 'fallito';
    }
    return 'inviato';
  } catch (errore) {
    logger.warn('[archivio] il flusso n8n non ha risposto', { tipo: avviso.tipo, idAttivita: avviso.idAttivita, errore: String(errore) });
    return 'fallito';
  }
}
