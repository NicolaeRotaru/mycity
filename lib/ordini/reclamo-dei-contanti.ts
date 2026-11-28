import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { formatPriceFromCents } from '@/lib/format';
import { notifyAdmins } from '@/lib/stripe/webhook/comune';
import { scriviCampanella } from '@/lib/ordini/campanella';
import { quantoSiPuoRestituire, type OrdineDaRimborsare } from '@/lib/rimborsi/regole-del-rimborso';
import { SEGNO_RECLAMO_DAL_SITO } from '@/lib/ordini/reclamo-aperto-dal-sito';

/**
 * 28/11/2026 (onda 3, R06-004) — L'ORDINE IN CONTANTI GIÀ INCASSATO: IL RECLAMO LO APRE IL SITO.
 *
 * Il fatto firmato pagamenti.rimborso-contanti (Nicola, 29/10): il rimborso di un ordine in contanti
 * già pagato e poi annullato «passa sempre dal reclamo, mezzo automatico: il sito apre da solo il
 * reclamo con la cifra». Nel codice l'annullo si fermava (`CONTANTI_INCASSATI`) senza scrivere niente,
 * e il pannello diceva all'amministratore «fai aprire al cliente un reclamo»: l'unica strada era che il
 * cliente, che magari aveva già telefonato perché il sito non lo sa usare, lo aprisse dal telefono. Nel
 * frattempo il bonifico del lunedì liberava al negozio il 90% dell'ordine, perché solo un reclamo aperto
 * lo ferma.
 *
 * Qui, col client di servizio (la regola `disputes_open_insert` ammette solo il cliente o il negozio):
 * il reclamo nasce aperto, del cliente dell'ordine (`opener_id`: lo vede dalla sua pagina e chi lo
 * chiude gli scrive), contro il negozio, con la cifra incassata e il motivo nella descrizione. La cifra
 * definitiva e il bonifico li decide chi lo chiude in Reclami (app/api/admin/disputes/[id]/resolve, che
 * rimette il tetto di quanto si può restituire). Un reclamo già aperto sullo stesso ordine (l'indice
 * `disputes_one_open_per_order`) non si raddoppia: si restituisce quello.
 *
 * Non lancia mai: chi chiama ha già deciso di non annullare, e senza reclamo risponde come prima.
 */
export type ReclamoDeiContanti =
  | { aperto: true; id: string; giaAperto: boolean; importoCents: number | null }
  | { aperto: false; perche: 'niente-da-restituire' | 'senza-cliente' | 'scrittura-caduta' };

type OrdineDelReclamo = OrdineDaRimborsare & { id: string; user_id?: string | null; seller_id?: string | null };

const RECLAMI_APERTI = ['open', 'under_review'];

async function reclamoGiaAperto(admin: SupabaseClient, orderId: string): Promise<string | null> {
  try {
    const { data, error } = await admin
      .from('disputes')
      .select('id')
      .eq('order_id', orderId)
      .in('status', RECLAMI_APERTI)
      .limit(1);
    if (error || !Array.isArray(data) || data.length === 0) return null;
    return String((data[0] as { id: unknown }).id);
  } catch {
    return null;
  }
}

export async function apriIlReclamoDeiContanti(
  admin: SupabaseClient,
  ordine: OrdineDelReclamo,
  opzioni: { motivo: string; chiAnnulla: 'amministrazione' | 'cliente' },
): Promise<ReclamoDeiContanti> {
  const codice = `#${ordine.id.slice(0, 6).toUpperCase()}`;
  const giaAperto = await reclamoGiaAperto(admin, ordine.id);
  if (giaAperto) return { aperto: true, id: giaAperto, giaAperto: true, importoCents: null };

  const quanto = quantoSiPuoRestituire(ordine);
  if (quanto.perche !== 'ok') return { aperto: false, perche: 'niente-da-restituire' };
  if (!ordine.user_id) return { aperto: false, perche: 'senza-cliente' };
  const cifra = formatPriceFromCents(quanto.massimoCents);

  const { data: riga, error } = await admin
    .from('disputes')
    .insert({
      order_id: ordine.id,
      opener_id: ordine.user_id,
      against_id: ordine.seller_id ?? null,
      reason: 'other',
      description:
        `${SEGNO_RECLAMO_DAL_SITO} ${opzioni.motivo}. Il cliente ha già pagato in contanti ${cifra}: ` +
        'il rimborso passa da questo reclamo, col bonifico al cliente.',
      status: 'open',
    })
    .select('id')
    .single();
  if (error || !riga) {
    // Un altro reclamo aperto nel frattempo (doppio tocco, il cliente dalla sua pagina): si usa quello.
    if ((error as { code?: string } | null)?.code === '23505' || /disputes_one_open_per_order/.test(error?.message ?? '')) {
      const altro = await reclamoGiaAperto(admin, ordine.id);
      if (altro) return { aperto: true, id: altro, giaAperto: true, importoCents: null };
    }
    logger.error('[reclamo-dei-contanti] reclamo non aperto: il rimborso dei contanti resta da avviare a mano', {
      orderId: ordine.id, code: (error as { code?: string } | null)?.code, message: error?.message,
    });
    return { aperto: false, perche: 'scrittura-caduta' };
  }
  const id = String((riga as { id: unknown }).id);

  const chi = opzioni.chiAnnulla === 'amministrazione' ? "l'amministrazione ha chiesto di annullarlo" : 'il cliente ha chiesto di annullarlo';
  try {
    await notifyAdmins(
      'Reclamo aperto dal sito: contanti da restituire',
      `L'ordine ${codice} è già pagato in contanti (${cifra}) e ${chi}: il sito ha aperto il reclamo con la cifra. ` +
        'Chiudilo in Reclami col rimborso: il bonifico al cliente compare in Bonifici di rimborso. ' +
        "Finché è aperto, il bonifico al negozio per quest'ordine resta fermo.",
      '/admin/disputes',
      { unaVoltaPer: `reclamo-nuovo:${id}` },
    );
  } catch (e) {
    logger.error('[reclamo-dei-contanti] avviso agli amministratori non partito', { orderId: ordine.id, e });
  }

  await scriviCampanella(admin, [
    {
      category: 'order',
      user_id: ordine.user_id,
      title: 'Abbiamo aperto un reclamo per restituirti i soldi',
      body: `L'ordine ${codice} era già pagato in contanti (${cifra}): per restituirteli abbiamo aperto noi il reclamo. Ti scriviamo per il bonifico.`,
      link: `/orders/${ordine.id}/dispute`,
    },
    ...(ordine.seller_id
      ? [{
          category: 'order',
          user_id: ordine.seller_id,
          title: 'Reclamo aperto su un ordine in contanti',
          body: `L'ordine ${codice} va rimborsato al cliente: finché il reclamo è aperto il bonifico di quell'ordine resta fermo.`,
          link: `/seller/orders/${ordine.id}`,
        }]
      : []),
  ], {
    dove: 'reclamo-dei-contanti',
    ordine: ordine.id,
    ripiego: {
      titolo: 'Reclamo aperto dal sito (avviso al cliente o al negozio non scritto)',
      corpo: `Reclamo sull'ordine ${codice} aperto dal sito, ma l'avviso al cliente o al negozio non è partito: avvisali tu.`,
      link: '/admin/disputes',
    },
  });

  return { aperto: true, id, giaAperto: false, importoCents: quanto.massimoCents };
}
