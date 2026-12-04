import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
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
 */

export type LetturaFondamenta = {
  numeriDisponibili: boolean;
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
    supa.from('vendite_al_banco').select('giorno').eq('seller_id', sellerId).eq('origine', 'cassa').gte('giorno', giornoDiPiacenza(30, adesso)).limit(1),
    supa.rpc('numeri_del_negozio', { p_seller: sellerId, p_giorni: 30 }),
  ]);

  annota('numeri dichiarati', sellerId, numeri.error);
  annota('vendite dell’anno', sellerId, vendite.error);
  annota('strumenti usati', sellerId, strumento.error);
  annota('collaboratori', sellerId, collaboratori.error);
  annota('vendite al banco', sellerId, cassa.error);
  annota('ordini', sellerId, ordini.error);
  const conti = (ordini.error ? null : ordini.data) as { ordini_contati?: unknown; ordini_nel_periodo?: unknown } | null;

  const riga = numeri.error ? null : ((numeri.data ?? null) as { incasso_annuo_euro: number | null; linea_mbps: number | null; persone_che_lavorano: number | null } | null);
  const dichiarati: NumeriDichiarati | null = numeri.error
    ? null
    : { incassoAnnuoEuro: riga?.incasso_annuo_euro ?? null, lineaMbps: riga?.linea_mbps ?? null, personeCheLavorano: riga?.persone_che_lavorano ?? null };

  return {
    numeriDisponibili: !tabellaNonAncoraCreata(numeri.error) && !numeri.error,
    haVenduto: conti ? haGiaVenduto(conti.ordini_contati, Number(conti.ordini_nel_periodo) || 0) : null,
    dichiarati,
    fondamenta: {
      incassoAnnuoEuro: dichiarati?.incassoAnnuoEuro ?? null,
      lineaMbps: dichiarati?.lineaMbps ?? null,
      personeCheLavorano: dichiarati?.personeCheLavorano ?? null,
      venditeOnlineAnnoCents: vendite.error ? null : venditeOnlineDellAnnoCents(vendite.data),
      collaboratoriAttivi: collaboratori.error ? null : (collaboratori.count ?? null),
      gestionaleConCassa: cassa.error ? null : (cassa.data ?? []).length > 0,
      schedaDallaFotoUsata: strumento.error ? null : usataNellUltimoAnno((strumento.data as { ultimo_uso?: string } | null)?.ultimo_uso ?? null, adesso),
    },
  };
}
