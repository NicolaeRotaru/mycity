import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { metricheVenditore, type OrdinePerMetriche } from '@/lib/metriche-venditore';
import { haGiaVenduto, type Fondamenta } from './dodici-voci';
import { giornoDiPiacenza, usataNellUltimoAnno, venditeOnlineDellAnnoCents, type NumeriDichiarati } from './fondamenta';
import { tabellaNonAncoraCreata } from './tabella-mancante';

/**
 * LE FONDAMENTA DI UN NEGOZIO, LETTE DAL DATABASE — 4/12/2026.
 *
 * Cinque letture in parallelo, tutte col client della sessione del negozio (le regole di accesso di
 * migrations/999zq le fanno valere anche qui) e tutte filtrate sul negozio per nome: un collaboratore
 * vede anche la riga dell'invito ricevuto da un altro negozio, e quella non è sua da contare.
 *
 * Ogni lettura risponde per sé: se una non riesce, o la sua tabella non c'è ancora, quel dato è
 * `null` («non lo so») e gli altri restano. `numeriDisponibili` dice se la tabella dei numeri c'è:
 * senza, il modulo per scriverli non compare.
 *
 * `haVenduto` serve alla pagina «Le 12 voci» (app/seller/dodici-voci), che non ha la dashboard
 * accanto: stessa regola della dashboard (`haGiaVenduto`, dalla funzione `numeri_del_negozio` della
 * migrazione 126, che c'è già anche prima della 999zq).
 *
 * Secondo collaudo, 4/12 notte — Se quella funzione non risponde, la dashboard ricade sugli ordini dei
 * trenta giorni letti uno per uno; qui no, e la pagina dava due punti in meno del riquadro, con la frase
 * «non risultano vendite». Adesso ricade allo stesso modo, con la stessa regola (`metricheVenditore`).
 * E una lettura caduta non si confonde più con «la tabella non c'è»: `numeriNonLetti` e `nonLette`
 * lo dicono, e la pagina avvisa invece di scrivere «non è ancora attiva».
 */

export type LetturaFondamenta = {
  numeriDisponibili: boolean;
  /** La tabella dei numeri c'è, ma la lettura non è riuscita (non è «non ancora attiva»). */
  numeriNonLetti: boolean;
  /** Almeno una lettura è caduta per un motivo diverso dalla tabella che manca: il conto può essere più basso del vero. */
  nonLette: boolean;
  /** Ha già venduto dal marketplace? `null` = non lo so. */
  haVenduto: boolean | null;
  dichiarati: NumeriDichiarati | null;
  fondamenta: Fondamenta;
};

type Errore = { code?: string | null; message?: string | null } | null;

function annota(cosa: string, sellerId: string, errore: Errore): void {
  if (errore && !tabellaNonAncoraCreata(errore)) logger.warn('[dodici-voci] lettura non riuscita', { cosa, sellerId, err: errore.message });
}

export async function leggiFondamenta(supa: SupabaseClient, sellerId: string, adesso: Date = new Date()): Promise<LetturaFondamenta> {
  const [numeri, vendite, strumento, collaboratori, cassa, ordini] = await Promise.all([
    supa.from('numeri_del_negozio_dichiarati').select('incasso_annuo_euro, linea_mbps, persone_che_lavorano').eq('seller_id', sellerId).maybeSingle(),
    // Senza parametro: la funzione conta gli ordini di chi chiama (migrations/999zq, ⑥).
    supa.rpc('vendite_online_dell_anno'),
    supa.from('strumenti_usati_dal_negozio').select('ultimo_uso').eq('seller_id', sellerId).eq('strumento', 'scheda_dalla_foto').maybeSingle(),
    supa.from('collaboratori_del_negozio').select('id', { count: 'exact', head: true }).eq('seller_id', sellerId).eq('stato', 'attivo'),
    supa.from('vendite_al_banco').select('giorno').eq('seller_id', sellerId).eq('origine', 'cassa').gte('giorno', giornoDiPiacenza(29, adesso)).limit(1), // oggi e i 29 giorni prima: trenta, come la pagina del banco
    supa.rpc('numeri_del_negozio', { p_seller: sellerId, p_giorni: 30 }),
  ]);

  annota('numeri dichiarati', sellerId, numeri.error);
  annota('vendite dell’anno', sellerId, vendite.error);
  annota('strumenti usati', sellerId, strumento.error);
  annota('collaboratori', sellerId, collaboratori.error);
  annota('vendite al banco', sellerId, cassa.error);
  annota('ordini', sellerId, ordini.error);
  const conti = (ordini.error ? null : ordini.data) as { ordini_contati?: unknown; ordini_nel_periodo?: unknown } | null;
  let haVenduto: boolean | null = null;
  let ordiniNonLetti = false;
  if (conti) {
    haVenduto = haGiaVenduto(conti.ordini_contati, Number(conti.ordini_nel_periodo) || 0);
  } else {
    // Come la dashboard (app/seller/dashboard/page.tsx): gli ordini dei trenta giorni, contati con la stessa regola.
    const inizio = new Date(adesso.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const trenta = await supa
      .from('orders')
      .select('total_price, delivery_status, payment_status, payment_method, application_fee_cents, shipping_cost, delivery_fee_cents, refunded_amount_cents, wallet_applied_cents, seller_payout_cents, seller_payout_reversed_cents, created_at')
      .eq('seller_id', sellerId)
      .gte('created_at', inizio);
    if (trenta.error) {
      ordiniNonLetti = true;
      annota('ordini dei trenta giorni', sellerId, trenta.error);
    } else {
      haVenduto = haGiaVenduto(undefined, metricheVenditore((trenta.data ?? []) as OrdinePerMetriche[]).ordini);
    }
  }

  const riga = numeri.error ? null : ((numeri.data ?? null) as { incasso_annuo_euro: number | null; linea_mbps: number | null; persone_che_lavorano: number | null } | null);
  const dichiarati: NumeriDichiarati | null = numeri.error
    ? null
    : { incassoAnnuoEuro: riga?.incasso_annuo_euro ?? null, lineaMbps: riga?.linea_mbps ?? null, personeCheLavorano: riga?.persone_che_lavorano ?? null };

  const caduta = (e: Errore) => !!e && !tabellaNonAncoraCreata(e);
  const venditeAnno = vendite.error ? null : venditeOnlineDellAnnoCents(vendite.data);
  // Se il conto degli ordini dice «non so», vendite pagate nell'anno vogliono dire «ha venduto».
  if (haVenduto === null && venditeAnno !== null && venditeAnno > 0) haVenduto = true;

  return {
    numeriDisponibili: !tabellaNonAncoraCreata(numeri.error) && !numeri.error,
    numeriNonLetti: caduta(numeri.error),
    nonLette: ordiniNonLetti || [numeri.error, vendite.error, strumento.error, collaboratori.error, cassa.error].some(caduta),
    haVenduto,
    dichiarati,
    fondamenta: {
      incassoAnnuoEuro: dichiarati?.incassoAnnuoEuro ?? null,
      lineaMbps: dichiarati?.lineaMbps ?? null,
      personeCheLavorano: dichiarati?.personeCheLavorano ?? null,
      venditeOnlineAnnoCents: venditeAnno,
      collaboratoriAttivi: collaboratori.error ? null : (collaboratori.count ?? null),
      gestionaleConCassa: cassa.error ? null : (cassa.data ?? []).length > 0,
      schedaDallaFotoUsata: strumento.error ? null : usataNellUltimoAnno((strumento.data as { ultimo_uso?: string } | null)?.ultimo_uso ?? null, adesso),
    },
  };
}
