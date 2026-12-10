import type { getAdminSupabase } from '@/lib/supabase/server';
import { logger } from '@/lib/logger';
import { tabellaNonAncoraCreata } from '@/lib/digitalizzazione/tabella-mancante';
import { leggiIndirizzo } from './sito-finito/indirizzo';
import { IL_SITO_DEL_PULSANTE_CONTA } from './sito-del-pulsante-interruttore';

/**
 * IL SITO DEL PULSANTE CONTA COME SITO DEL NEGOZIO? — settimo e ottavo collaudo, 10/12/2026.
 *
 * Il pulsante «Genera il mio sito» (migrazione 999zt) mette online un sito del negozio. Il sesto giro lo contava solo
 * sulla pagina «Sito web» del negozio gratis. Le altre schermate continuavano a dire «non hai ancora un sito»:
 * - il link pubblico del preventivo;
 * - la stessa pagina per chi è abbonato;
 * - «La tua attività su 12 voci» in dashboard;
 * - il primo numero dell'Analisi.
 * Adesso tutte leggono la stessa risposta, calcolata qui.
 *
 * La scelta di contarlo è una riga sola, in lib/agenzia/sito-del-pulsante-interruttore.ts.
 *
 * Fuori da qui esce solo il sì o il no: mai l'indirizzo del sito né lo stato della corsa (il link pubblico è
 * aperto a chiunque abbia il codice).
 */
export { IL_SITO_DEL_PULSANTE_CONTA };

type Admin = ReturnType<typeof getAdminSupabase>;

/**
 * Ottavo collaudo (A2) — «SITO ONLINE» HA UNA DEFINIZIONE SOLA: la prima pagina c'è, col suo percorso.
 *
 * Prima ce n'erano due. Il preventivo contava un sito con la riga piena anche senza pagine. Il riquadro e /sito
 * volevano almeno una pagina. Un sito senza pagine diventava «ce l'hai già» per il preventivo e «nessun sito» per il
 * riquadro, e /sito rispondeva «non c'è».
 *
 * La stessa regola, scritta per il database, è `sito->pagine->0->>percorso IS NOT NULL` (vedi `haIlSitoDelPulsante`).
 * Le due forme dicono la stessa cosa in tutti i casi, provati su Postgres: senza sito, senza `pagine`, `pagine` che
 * è un testo o un oggetto, elenco vuoto, `[null]`, prima pagina senza percorso, prima pagina col percorso. Il «come
 * c'è» conta: Postgres tratta un valore semplice come un elenco di un elemento, quindi «la prima pagina c'è» da sola
 * non bastava. Ogni sito salvato ha la prima pagina col percorso «/» (`sitoDallaRisposta` lo controlla).
 */
export function haLePagine(sito: unknown): boolean {
  const pagine = sito && typeof sito === 'object' ? (sito as { pagine?: unknown }).pagine : undefined;
  if (!Array.isArray(pagine)) return false;
  const prima = pagine[0] as { percorso?: unknown } | null | undefined;
  return !!prima && typeof prima === 'object' && prima.percorso !== undefined && prima.percorso !== null;
}

/**
 * Il negozio ha online un sito fatto col pulsante? Conta solo se il sito ha le pagine (`haLePagine`): la prima corsa
 * ancora in preparazione no; una corsa nuova con il sito di prima ancora online sì. Si legge solo il codice del
 * negozio, non il sito (che pesa fino a 200 KB): il filtro sulla prima pagina lo fa il database.
 *
 * Una lettura caduta, o la tabella che non c'è ancora, vale «no». Ottavo collaudo: una lettura caduta per un altro
 * motivo adesso finisce nel log. Senza, un filtro rifiutato dal database avrebbe spento in silenzio il sito del
 * pulsante su tutte le schermate.
 */
export async function haIlSitoDelPulsante(admin: Admin, sellerId: string): Promise<boolean> {
  if (!IL_SITO_DEL_PULSANTE_CONTA) return false;
  const r = await admin.from('siti_dal_pulsante').select('seller_id').eq('seller_id', sellerId).not('sito->pagine->0->>percorso', 'is', null).maybeSingle();
  if (r.error && !tabellaNonAncoraCreata(r.error)) {
    logger.warn('[sito-del-pulsante] non so se il negozio ha il sito del pulsante: vale «no»', { sellerId, message: r.error.message, code: (r.error as { code?: string }).code ?? null });
  }
  return !r.error && !!r.data;
}

/** Dove MyCity serve i siti dei negozi: il dominio del marketplace e le anteprime di Vercel. */
const DOMINI_DEI_NOSTRI_SITI = ['mycity-marketplace.com', 'mycity.it', 'vercel.app'];

/**
 * Ottavo collaudo (M-B) — È L'INDIRIZZO DI UN SITO FATTO DA MYCITY?
 *
 * I siti fatti da noi stanno a `/sito/<nome>-<8 cifre>`, sul dominio del marketplace o su un'anteprima di Vercel:
 * quello del pulsante e quello nato con un ordine. Il negozio può scriverne l'indirizzo in «I tuoi canali», e il
 * modulo lo accetta. Prima quell'indirizzo valeva «il sito suo, fatto da altri». L'offerta proponeva di rifarlo
 * («Rifacciamo il tuo sito completo… Col Business lo rifacciamo per intero»), e «Analizza il mio sito» faceva
 * misurare a Google il sito scritto da noi per venderne il rifacimento.
 *
 * Questa è la funzione sola che lo riconosce: la usano il preventivo, l'offerta, le 12 voci, l'Analisi e la misura
 * di Google. Un sito di un altro dominio con un percorso simile («forno.it/sito/menu-20240101») non è nostro.
 */
export function eUnIndirizzoDeiNostriSiti(indirizzo: unknown): boolean {
  if (typeof indirizzo !== 'string') return false;
  const t = indirizzo.trim();
  if (!t) return false;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`);
  } catch {
    return false;
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!DOMINI_DEI_NOSTRI_SITI.some((d) => host === d || host.endsWith(`.${d}`))) return false;
  const [primo, pezzo] = url.pathname.split('/').filter(Boolean);
  if (primo?.toLowerCase() !== 'sito' || !pezzo) return false;
  try {
    return leggiIndirizzo(decodeURIComponent(pezzo)) !== null;
  } catch {
    return false;
  }
}

/** Il sito scritto in «I tuoi canali» è un sito suo, fatto da altri? Vuoto, o un indirizzo dei nostri siti: no. */
export function sitoScrittoSuo(website: unknown): boolean {
  return typeof website === 'string' && website.trim() !== '' && !eUnIndirizzoDeiNostriSiti(website);
}

/**
 * L'indirizzo scritto in «I tuoi canali» conta come sito del pulsante? Sì se è uno dei nostri siti e l'interruttore
 * è acceso. Spento, non conta come niente: né sito suo né sito del pulsante.
 */
export function contaComeSitoDelPulsante(website: unknown): boolean {
  return IL_SITO_DEL_PULSANTE_CONTA && eUnIndirizzoDeiNostriSiti(website);
}

/**
 * I canali del negozio senza il nostro indirizzo come sito suo: per chi conta il sito suo (il preventivo e l'offerta).
 * Il resto dei canali resta com'è; l'oggetto originale non si tocca.
 */
export function senzaIlNostroSito<T>(socials: T): T {
  if (!socials || typeof socials !== 'object') return socials;
  const { website, ...resto } = socials as Record<string, unknown>;
  return (eUnIndirizzoDeiNostriSiti(website) ? resto : socials) as T;
}
