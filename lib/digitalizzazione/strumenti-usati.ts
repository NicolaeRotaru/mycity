import { getAdminSupabase } from '@/lib/supabase/server';
import { logger } from '@/lib/logger';
import { tabellaNonAncoraCreata } from './tabella-mancante';

/**
 * «HA USATO LA SCHEDA DALLA FOTO» — 4/12/2026 (le fondamenta delle dodici voci).
 *
 * La voce europea sugli strumenti che leggono le foto conta quando il negozio li USA, non quando ci
 * sono. Le due rotte che scrivono una scheda prodotto da una foto (app/api/vision/extract-product ed
 * extract-products) chiamano questa funzione dopo una lettura riuscita: un uso in più nella tabella
 * `strumenti_usati_dal_negozio` (migrations/999zq), con la funzione `segna_strumento_usato` che solo
 * la chiave di servizio può chiamare.
 *
 * Non ferma mai la risposta al negoziante: al massimo due secondi, e un errore si annota e basta.
 * Prima della migrazione la funzione non c'è: niente da annotare.
 */

const TEMPO_MASSIMO_MS = 2_000;

type Esito = { error: { code?: string | null; message?: string | null } | null };

export async function segnaSchedaDallaFoto(sellerId: string): Promise<void> {
  try {
    const chiamata = Promise.resolve(
      getAdminSupabase().rpc('segna_strumento_usato', { p_seller: sellerId, p_strumento: 'scheda_dalla_foto' }),
    ) as Promise<Esito>;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const scaduto = new Promise<Esito>((r) => {
      timer = setTimeout(() => r({ error: { message: 'tempo scaduto' } }), TEMPO_MASSIMO_MS);
    });
    const esito = await Promise.race([chiamata, scaduto]).finally(() => clearTimeout(timer));
    if (esito.error && !tabellaNonAncoraCreata(esito.error)) {
      logger.warn('[dodici-voci] uso della scheda dalla foto non segnato', { sellerId, err: esito.error.message });
    }
  } catch (errore) {
    logger.warn('[dodici-voci] uso della scheda dalla foto non segnato', { sellerId, err: String(errore) });
  }
}
