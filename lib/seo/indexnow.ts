import { env } from '@/lib/env';
import { logger } from '@/lib/logger';

/**
 * 11/12/2026 — BING SAPEVA DI UNA PAGINA NUOVA SOLO QUANDO RIPASSAVA LA MAPPA.
 *
 * `app/sitemap.ts` non scrive `lastModified` (le tabelle non hanno una colonna di modifica), e
 * nessun punto del sito avvisava i motori: un prodotto appena pubblicato o un negozio appena
 * approvato aspettavano il prossimo passaggio del robot sulla mappa, che può arrivare dopo giorni.
 *
 * IndexNow è il protocollo aperto con cui un sito dice «questa pagina è nuova o cambiata».
 * L'indirizzo comune `api.indexnow.org` smista l'avviso a Bing e agli altri motori aderenti
 * (Google non aderisce: per lui resta la mappa). Il motore controlla che l'avviso venga davvero
 * da noi leggendo la chiave pubblicata in `/indexnow-key.txt` (app/indexnow-key.txt/route.ts).
 *
 * L'avviso è un di più, mai un ostacolo: se manca la chiave, se il sito non è su https (computer
 * di chi sviluppa, anteprime) o se la rete sbaglia, non parte o si scrive nei log. Non lancia mai.
 */

export const INDIRIZZO_INDEXNOW = 'https://api.indexnow.org/indexnow';
export const PERCORSO_CHIAVE = '/indexnow-key.txt';
/** Il protocollo accetta al massimo 10.000 indirizzi per avviso. */
export const TETTO_INDIRIZZI = 10_000;
const TEMPO_MASSIMO_MS = 5_000;
const FORMA_CHIAVE = /^[a-zA-Z0-9-]{8,128}$/;

/**
 * Il negozio di prova non si annuncia ai motori, né lui né i suoi prodotti. È lo stesso elenco di
 * `NEGOZI_DI_PROVA` in app/sitemap.ts: se ne aggiungi uno, aggiungilo in tutti e due.
 */
const NEGOZI_DI_PROVA = new Set(['44444444-4444-4444-4444-aaaaaaaa0001']);
export function negozioDiProva(sellerId: string | null | undefined): boolean {
  return !!sellerId && NEGOZI_DI_PROVA.has(sellerId);
}

/** Gli indirizzi pubblici veri (gli stessi della mappa, app/sitemap.ts): /product/<id> e /store/<id>. */
export const percorsoProdotto = (id: string) => `/product/${encodeURIComponent(id)}`;
export const percorsoNegozio = (id: string) => `/store/${encodeURIComponent(id)}`;

export type CorpoIndexNow = { host: string; key: string; keyLocation: string; urlList: string[] };
export type EsitoIndexNow =
  | { inviato: true; stato: number; indirizzi: number }
  | { inviato: false; motivo: string };

/** La chiave, solo se ha la forma che il protocollo accetta (8-128 tra lettere, cifre e trattino). */
export function chiaveIndexNow(): string | undefined {
  const k = env.indexNowKey();
  return k && FORMA_CHIAVE.test(k) ? k : undefined;
}

/**
 * Il corpo dell'avviso. Funzione pura: accetta percorsi («/product/abc») o indirizzi interi, tiene
 * solo quelli del nostro dominio, toglie i doppioni e si ferma a 10.000.
 */
export function corpoIndexNow(percorsiOIndirizzi: readonly string[], appUrl: string, key: string): CorpoIndexNow {
  const base = new URL(appUrl);
  const visti = new Set<string>();
  for (const voce of percorsiOIndirizzi) {
    if (typeof voce !== 'string' || voce.trim() === '') continue;
    let u: URL;
    try {
      u = new URL(voce.trim(), base);
    } catch {
      continue;
    }
    if (u.host !== base.host || u.protocol !== base.protocol) continue;
    u.hash = '';
    visti.add(u.toString());
    if (visti.size >= TETTO_INDIRIZZI) break;
  }
  const radice = base.origin;
  return { host: base.host, key, keyLocation: `${radice}${PERCORSO_CHIAVE}`, urlList: [...visti] };
}

function siamoInAnteprima(): boolean {
  const v = process.env.VERCEL_ENV ?? process.env.NEXT_PUBLIC_VERCEL_ENV;
  return v === 'preview' || v === 'development';
}

/** Avvisa IndexNow delle pagine nate o cambiate. Non lancia mai: l'esito dice se è partito. */
export async function avvisaIndexNow(percorsiOIndirizzi: readonly string[]): Promise<EsitoIndexNow> {
  try {
    const key = chiaveIndexNow();
    if (!key) return { inviato: false, motivo: 'chiave INDEXNOW_KEY assente o non valida' };
    const appUrl = env.appUrl();
    if (!appUrl.startsWith('https://')) return { inviato: false, motivo: 'il sito non è su https' };
    if (siamoInAnteprima()) return { inviato: false, motivo: 'anteprima: si avvisa solo dalla produzione' };

    const corpo = corpoIndexNow(percorsiOIndirizzi, appUrl, key);
    if (corpo.urlList.length === 0) return { inviato: false, motivo: 'nessun indirizzo del nostro dominio' };

    const risposta = await fetch(INDIRIZZO_INDEXNOW, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(corpo),
      signal: AbortSignal.timeout(TEMPO_MASSIMO_MS),
    });
    // 200 = ricevuto, 202 = ricevuto e chiave ancora da verificare. Il resto si scrive nei log.
    if (!risposta.ok) {
      logger.warn('[indexnow] avviso respinto', { stato: risposta.status, indirizzi: corpo.urlList.length });
      return { inviato: false, motivo: `risposta ${risposta.status}` };
    }
    return { inviato: true, stato: risposta.status, indirizzi: corpo.urlList.length };
  } catch (e) {
    logger.warn('[indexnow] avviso non partito', { message: e instanceof Error ? e.message : 'errore' });
    return { inviato: false, motivo: 'errore di rete' };
  }
}
