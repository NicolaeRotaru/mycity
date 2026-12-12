import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { ABBONAMENTI, FASCE, leggiImpostazioniAgenzia, type Abbonamento } from './preventivo';
import { alPrimoAbbonamentoPagato } from './abbonamento-attivo-n8n';

/**
 * L'ABBONAMENTO IN CONTANTI SBLOCCA LA PAGINA DEL NEGOZIO — 27/11/2026.
 *
 * Nicola, 27/11 02:26, sul riquadro «Il titolare di … ha detto sì?» della pagina dell'agente: «in questo
 * punto bisogna selezionare di che abbonamento ha scelto l'imprenditore», e «in automatico deve sbloccarsi
 * la pagina del venditore in base all'abbonamento». Le sue scelte dello stesso minuto:
 *  · la pagina si sblocca SUBITO, al «Sì» dell'agente: i contanti si ritirano dopo, al primo servizio
 *    (fatto `sdg.pagamento`). Se non paga, Nicola lo ferma lui;
 *  · lo sblocco dura FINO ALLA DISDETTA, come l'abbonamento online.
 *
 * Lo sblocco è una riga di `abbonamenti_servizi` con `origine = 'contanti'` (migrazione 999): tutto quello
 * che già si apre con un abbonamento attivo (vetrina dopo l'approvazione, scheda, rapporto, riquadro della
 * dashboard) la legge da sé, nella fascia scelta. Un negozio ne ha al massimo una in corso.
 * Il canone scritto è quello del listino (`site_settings.agenzia`, o il prezzo di Nicola nel codice): è il
 * promemoria di quanto incassare, non un addebito. Nessun soldo si muove da qui.
 */

export const fasciaValida = (v: unknown): v is Abbonamento => typeof v === 'string' && (ABBONAMENTI as readonly string[]).includes(v);

export type EsitoSblocco =
  /** Riga nuova: la pagina si apre adesso. */
  | { esito: 'sbloccata'; fascia: Abbonamento }
  /** C'era già, nella stessa fascia: niente da fare (al più il canone passa al listino del link, R03-002). */
  | { esito: 'gia-sbloccata'; fascia: Abbonamento }
  /** C'era già in un'altra fascia: ora è nella nuova. */
  | { esito: 'cambiata'; fascia: Abbonamento; da: Abbonamento }
  /** Ha già un abbonamento pagato online: quello vale, e qui non si scrive niente. */
  | { esito: 'gia-online'; fascia: Abbonamento }
  | { esito: 'guasto'; dettaglio: string };

const IN_CORSO = ['active', 'past_due'] as const;

/**
 * Il canone che il link mostra adesso per quella fascia (`p.prezzi[f]` di app/preventivo/[codice]/page.tsx), in
 * centesimi: le impostazioni dell'agenzia, o il prezzo di Nicola. `null` = «su richiesta» o impostazioni non lette.
 */
async function canoneDelLink(admin: SupabaseClient, fascia: Abbonamento): Promise<number | null> {
  const { data, error } = await admin.from('site_settings').select('agenzia').eq('id', 1).maybeSingle();
  return error ? null : leggiImpostazioniAgenzia((data as { agenzia?: unknown } | null)?.agenzia).prezzi[fascia];
}

/** Il canone del listino per quella fascia, in centesimi: le impostazioni dell'agenzia, o il prezzo di Nicola. */
async function canoneDiListino(admin: SupabaseClient, fascia: Abbonamento): Promise<number> {
  // «Su richiesta» o impostazioni non lette: la colonna vuole un numero, e il promemoria resta il prezzo di Nicola.
  return (await canoneDelLink(admin, fascia)) ?? FASCE[fascia].prezzoMese;
}

type Riga = { id: string; fascia: string; origine: string | null; canone_centesimi?: number | null };

async function righeInCorso(admin: SupabaseClient, sellerId: string): Promise<{ righe: Riga[] } | { errore: string }> {
  const { data, error } = await admin
    .from('abbonamenti_servizi')
    .select('id, fascia, origine, canone_centesimi')
    .eq('seller_id', sellerId)
    .in('stato', [...IN_CORSO])
    .limit(20);
  if (error) return { errore: error.message };
  return { righe: (data ?? []) as Riga[] };
}

/**
 * Porta alla fascia scelta la riga in contanti che c'è, solo se è ancora in contanti e in corso: la scrittura
 * stessa lo controlla, così un «Ferma» di Nicola arrivato fra la lettura e qui non viene riscritto come
 * «cambiata» su una riga già fermata.
 */
async function cambiaFascia(admin: SupabaseClient, riga: Riga, fascia: Abbonamento, canoneGiaLetto?: number): Promise<EsitoSblocco> {
  const da = fasciaValida(riga.fascia) ? riga.fascia : fascia;
  const canone = canoneGiaLetto ?? (await canoneDiListino(admin, fascia));
  const { data, error } = await admin
    .from('abbonamenti_servizi')
    .update({ fascia, canone_centesimi: canone, aggiornato_il: new Date().toISOString() })
    .eq('id', riga.id)
    .eq('origine', 'contanti')
    .in('stato', [...IN_CORSO])
    .select('id');
  if (error) return { esito: 'guasto', dettaglio: error.message };
  if ((data ?? []).length === 0) return { esito: 'guasto', dettaglio: 'l’abbonamento in contanti è stato fermato nel frattempo' };
  return { esito: 'cambiata', fascia, da };
}

/**
 * 4/12/2026 (R03-002) — A FASCIA UGUALE IL CANONE PASSA A QUELLO CHE IL LINK MOSTRA, FINCHÉ NON SI È INCASSATO.
 *
 * La riga nasce al «Sì» dell'agente col listino di quel giorno; il titolare conferma dal link il listino di adesso
 * (Nicola, 2/12: «I nuovi prezzi valgono per tutti»). L'ordine di SDG prende il canone dalla riga
 * (lib/agenzia/ordine-sdg.ts) e la pagina dell'agente dall'ordine: se la riga resta vecchia, SDG ritira il prezzo
 * vecchio. Finché per il negozio non c'è l'ordine di SDG non c'è stato un primo servizio, quindi niente contanti
 * ritirati: la riga si porta al listino del link, come in `cambiaFascia`. Con l'ordine già nato l'abbonamento è
 * attivo e tiene il suo canone. Il canone da scrivere, o `null` per non toccare niente: anche con il listino «su
 * richiesta» o non letto, e con l'ordine non letto (come prima).
 */
async function canoneDaRiallineare(admin: SupabaseClient, sellerId: string, riga: Riga, fascia: Abbonamento): Promise<number | null> {
  try {
    const delLink = await canoneDelLink(admin, fascia);
    if (delLink === null || riga.canone_centesimi === delLink) return null;
    const ordine = await admin.from('ordini_sdg').select('id').eq('seller_id', sellerId).maybeSingle();
    if (ordine.error) {
      logger.warn('[abbonamento-contanti] ordine di SDG non letto: il canone in contanti resta com’è', { sellerId, message: ordine.error.message });
      return null;
    }
    return ordine.data ? null : delLink;
  } catch (e) {
    logger.warn('[abbonamento-contanti] listino o ordine di SDG non letti: il canone in contanti resta com’è', { sellerId, errore: String(e) });
    return null;
  }
}

/**
 * 28/11/2026 (onda 3, R11-004) — LO SBLOCCO IN CONTANTI APRE SCHEDA E PAGELLA COME IL PRIMO PAGAMENTO ONLINE.
 *
 * Nicola, 25/11: la scheda del cliente e la pagella arrivano dopo l'abbonamento, e al primo abbonamento pagato
 * online il webhook chiama `alPrimoAbbonamentoPagato` (lib/agenzia/abbonamento-attivo-n8n.ts): l'indirizzo
 * confermato della scheda entra nel profilo e parte il flusso 18 (la pagella a Nicola). Nicola, 27/11: lo
 * sblocco in contanti vale come l'abbonamento, e tutto quello che si apre con un abbonamento attivo si apre
 * anche con lui. La strada dei contanti però non lo chiamava mai: per un negozio già iscritto (modulo 12, /sell)
 * la pagella non arrivava e l'indirizzo restava fuori dal profilo.
 *
 * Si chiama solo quando chi sblocca lo chiede (`apriSchedaEPagella`): il pulsante dell'agente NON lo chiede per
 * un'attività che nasce adesso, perché per lei parte il flusso 16 con la sua analisi (il doppione da evitare
 * detto dal collaudo). E solo al PRIMO abbonamento del negozio: la riga appena scritta è l'unica che ha, in
 * qualunque stato e da qualunque strada. Un negozio che ha già avuto un abbonamento (anche fermato) ha già
 * avuto scheda e pagella, e la pagella non si rimanda.
 */
export type OpzioniSblocco = {
  apriSchedaEPagella?: boolean;
  /** Dove far girare quel lavoro (per esempio dopo la risposta). Senza, si aspetta qui: non lancia mai. */
  dopo?: (lavoro: () => Promise<void>) => void;
};

async function eIlPrimoAbbonamento(admin: SupabaseClient, sellerId: string): Promise<boolean> {
  try {
    const { data, error } = await admin.from('abbonamenti_servizi').select('id').eq('seller_id', sellerId).limit(2);
    if (error) {
      logger.warn('[abbonamento-contanti] abbonamenti non letti: scheda e pagella non aperte da qui', { sellerId, message: error.message });
      return false;
    }
    return (data ?? []).length === 1;
  } catch (e) {
    logger.warn('[abbonamento-contanti] abbonamenti non letti: scheda e pagella non aperte da qui', { sellerId, errore: String(e) });
    return false;
  }
}

/**
 * Sblocca la pagina del negozio nella fascia scelta, in contanti. Si può chiamare più volte: la seconda
 * volta non crea una riga nuova, e se la fascia è cambiata la aggiorna. Non tocca mai un abbonamento Stripe.
 */
export async function sbloccaInContanti(admin: SupabaseClient, sellerId: string, fascia: Abbonamento, opzioni: OpzioniSblocco = {}): Promise<EsitoSblocco> {
  if (!fasciaValida(fascia)) return { esito: 'guasto', dettaglio: `fascia non valida: ${String(fascia)}` };
  const prima = await righeInCorso(admin, sellerId);
  if ('errore' in prima) return { esito: 'guasto', dettaglio: prima.errore };

  // Un abbonamento pagato online vale più di qualunque scelta a voce: non si affianca una seconda riga.
  const online = prima.righe.find((r) => (r.origine ?? 'stripe') !== 'contanti');
  if (online && fasciaValida(online.fascia)) return { esito: 'gia-online', fascia: online.fascia };

  const contanti = prima.righe.find((r) => r.origine === 'contanti');
  const adesso = new Date().toISOString();
  if (contanti) {
    if (contanti.fascia === fascia) {
      // R03-002 — Stessa fascia: il canone passa al listino del link se l'ordine di SDG non c'è ancora.
      const canone = await canoneDaRiallineare(admin, sellerId, contanti, fascia);
      const allineata = canone === null ? null : await cambiaFascia(admin, contanti, fascia, canone);
      if (allineata?.esito === 'guasto') logger.error('[abbonamento-contanti] canone in contanti non portato al listino', { sellerId, fascia, dettaglio: allineata.dettaglio });
      return { esito: 'gia-sbloccata', fascia };
    }
    return cambiaFascia(admin, contanti, fascia);
  }

  const canone = await canoneDiListino(admin, fascia);
  const { error } = await admin.from('abbonamenti_servizi').insert({
    seller_id: sellerId,
    fascia,
    canone_centesimi: canone,
    origine: 'contanti',
    stato: 'active',
    rinnovo_il: null,
    aggiornato_il: adesso,
  });
  if (error) {
    // Due pressioni insieme: la riga l'ha scritta l'altra (indice unico della 999). Si rilegge.
    if (String((error as { code?: string }).code) === '23505') {
      const dopo = await righeInCorso(admin, sellerId);
      const sua = 'righe' in dopo ? dopo.righe.find((r) => r.origine === 'contanti') : undefined;
      if (sua && sua.fascia === fascia) return { esito: 'gia-sbloccata', fascia };
      // 28/11/2026 (onda 3, R11-003) — L'altra pressione aveva un'altra fascia: la pagina È sbloccata, solo in
      // quella. Si fa come la seconda pressione di sempre: la fascia passa a questa. Prima qui si rispondeva
      // «guasto», e l'agente leggeva «la pagina non si è sbloccata» su una pagina sbloccata.
      if (sua) return cambiaFascia(admin, sua, fascia);
    }
    return { esito: 'guasto', dettaglio: error.message };
  }
  // R11-004 — Il primo abbonamento del negozio: scheda e pagella, come il primo pagamento online.
  if (opzioni.apriSchedaEPagella && (await eIlPrimoAbbonamento(admin, sellerId))) {
    const lavoro = () => alPrimoAbbonamentoPagato(admin, sellerId);
    if (opzioni.dopo) opzioni.dopo(lavoro);
    else await lavoro();
  }
  return { esito: 'sbloccata', fascia };
}

/** Lo sblocco è andato a buon fine (la pagina del negozio è aperta in quella fascia, o in una pagata online). */
export const sbloccoRiuscito = (e: EsitoSblocco): e is Exclude<EsitoSblocco, { esito: 'guasto' }> => e.esito !== 'guasto';

/**
 * La scelta dell'agente sul preventivo col link (colonna `fascia_scelta`), solo finché è aperto: così il
 * link apre il preventivo su quella fascia e Admin → Preventivi col link la mostra. Quando il titolare
 * accetta, vale la sua (lib/agenzia/preventivo-col-codice.ts).
 */
export async function segnaLaSceltaSulPreventivo(admin: SupabaseClient, sellerId: string, fascia: Abbonamento): Promise<boolean> {
  // R04-004 — Nessuna riga toccata (preventivo non più aperto) non è «scritto»: `count` 0 dà falso.
  const { error, count } = await admin.from('preventivi_con_codice').update({ fascia_scelta: fascia }, { count: 'exact' }).eq('seller_id', sellerId).eq('stato', 'aperto');
  return !error && count !== 0;
}

/**
 * Ferma l'abbonamento in contanti di un negozio (Nicola, 27/11: «se non paga, fermalo tu»; o la disdetta del
 * titolare). La riga non si cancella: passa a `canceled` e resta nello storico. La pagina torna in demo da sola:
 * la vetrina guarda solo gli abbonamenti in corso, e scheda e rapporto non contano un abbonamento in contanti
 * fermato (`statoCheApre`, lib/agenzia/scheda-dopo-abbonamento.ts). Un abbonamento Stripe non si tocca mai da qui.
 * 2/12/2026 — Chi ha detto sì a MyCity (`su_mycity`, 999zm) resta in vetrina: MyCity è gratis, si chiudono solo
 * scheda, rapporto e servizi.
 * Restituisce quante righe ha fermato (0 se non ce n'era una in corso), o `null` per un guasto.
 */
export async function fermaInContanti(admin: SupabaseClient, sellerId: string): Promise<number | null> {
  const { data, error } = await admin
    .from('abbonamenti_servizi')
    .update({ stato: 'canceled', aggiornato_il: new Date().toISOString() })
    .eq('seller_id', sellerId)
    .eq('origine', 'contanti')
    .in('stato', [...IN_CORSO])
    .select('id');
  if (error) {
    // R03-005 — Un guasto non resta muto: senza questa riga «non sono riuscito a fermarlo» non lascia traccia.
    logger.error('[abbonamento-contanti] fermo in contanti non riuscito', { sellerId, message: error.message });
    return null;
  }
  return (data ?? []).length;
}

/**
 * Il primo mese a metà vale ancora? Sì se il negozio non ha mai avuto un abbonamento, OPPURE se l'unico che ha
 * è quello in contanti in corso: è proprio il primo, sbloccato al «Sì» e non ancora pagato (collaudo del 27/11:
 * la riga scritta al «Sì» toglieva dal link il «primo mese a metà»). Un abbonamento in contanti già fermato,
 * o uno Stripe, è già stato avuto: niente sconto.
 */
export function primoMeseAncoraScontato(righe: { stato?: string | null; origine?: string | null }[]): boolean {
  return righe.every((r) => r.origine === 'contanti' && (IN_CORSO as readonly string[]).includes(String(r.stato)));
}
