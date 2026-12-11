'use client';

import { useQuery } from '@tanstack/react-query';
import { CHIAVE_CANALI, CHIAVE_LAVORO_CONSEGNATO, CHIAVE_PREVENTIVO, leggiCanali, leggiLavoroConsegnato, leggiPreventivoAgenzia } from '@/components/seller/preventivo-agenzia';
import { CHIAVE_DODICI_VOCI, leggiFondamentaDelNegozio } from '@/components/seller/dodici-voci-client';
import { AI_NEGOZI_ACCESA } from '@/lib/funzioni-al-lancio';
import { dodiciVoci, type DodiciVoci } from '@/lib/digitalizzazione/dodici-voci';
import type { LetturaFondamenta } from '@/lib/digitalizzazione/leggi-fondamenta';

/**
 * LE QUATTRO LETTURE DELLE DODICI VOCI, IN UN POSTO SOLO — 4/12/2026.
 *
 * Le usano il riquadro in dashboard (components/seller/RiquadroDodiciVoci.tsx) e la pagina «Le 12
 * voci» (app/seller/dodici-voci). Prima stavano scritte nel riquadro: con due copie, il numero della
 * dashboard e quello della pagina potevano divergere. Stesse chiavi di React Query del resto del
 * pannello: ogni lettura parte una volta sola.
 *
 * `haVenduto`: la dashboard lo passa (ha appena contato gli ordini); la pagina no, e lo prende dalla
 * lettura delle fondamenta. `moduloSotto`: il riquadro ha il modulo dei numeri sotto, la pagina no.
 *
 * Se la lettura dell'abbonamento non riesce non c'è conto: un punto in meno detto per sbaglio è un
 * invito a pagare un servizio che il negozio ha già.
 */

export type StatoDodiciVoci =
  | { pronto: false; abbonamentoNonLetto: boolean }
  | {
      pronto: true;
      voci: DodiciVoci;
      lettura: LetturaFondamenta | null;
      canaliNonLetti: boolean;
      /** Le fondamenta o il lavoro consegnato non si sono letti: il conto può essere più basso del vero. */
      datiNonLetti: boolean;
    };

export function useDodiciVoci(opzioni: { haVenduto?: boolean | null; moduloSotto: boolean }): StatoDodiciVoci {
  const preventivo = useQuery({ queryKey: CHIAVE_PREVENTIVO, queryFn: leggiPreventivoAgenzia, retry: false });
  const canali = useQuery({ queryKey: CHIAVE_CANALI, queryFn: leggiCanali, retry: false });
  const fondamenta = useQuery({ queryKey: CHIAVE_DODICI_VOCI, queryFn: leggiFondamentaDelNegozio, retry: false });
  const lavoro = useQuery({ queryKey: CHIAVE_LAVORO_CONSEGNATO, queryFn: leggiLavoroConsegnato, retry: false });

  if (preventivo.isLoading || canali.isLoading || fondamenta.isLoading || lavoro.isLoading || preventivo.isError) {
    return { pronto: false, abbonamentoNonLetto: preventivo.isError };
  }

  const lettura = (fondamenta.data ?? null) as LetturaFondamenta | null;
  const attivo = preventivo.data?.attivo ?? null;
  const c = canali.data ?? {};
  const voci = dodiciVoci({
    sitoWeb: c.website,
    social: [c.instagram, c.facebook, c.tiktok],
    // In ritardo di pagamento è ancora suo, e lo sta pagando; regalato non conta come pagato, ma non
    // si invita a sceglierne uno chi ce l'ha già.
    abbonamento: attivo === null ? 'nessuno' : attivo.incluso === true ? 'regalato' : 'pagato',
    haVenduto: opzioni.haVenduto !== undefined ? opzioni.haVenduto : (lettura?.haVenduto ?? null),
    schedaDallaFotoAccesa: AI_NEGOZI_ACCESA,
    // Il sito fatto da noi conta solo se l'ordine lo dà per pronto (online): un indirizzo scritto non basta.
    sitoFattoDaNoi: lavoro.data?.ordine?.sito?.stato === 'pronto' ? (lavoro.data.ordine.sito.indirizzo ?? null) : null,
    // Settimo collaudo: il sito del pulsante online, dal server (preventivo). Prima diceva «Il sito arriva con l'abbonamento».
    sitoDelPulsante: preventivo.data?.sitoDelPulsante === true,
    // Decimo collaudo (B M-1): di chi è la vetrina scritta come sito lo sa il server, che conosce l'id del negozio.
    indirizzoNostro: preventivo.data?.indirizzoNostro ?? null,
    fondamenta: lettura?.fondamenta ?? null,
    // «Scrivi qui sotto» solo se qui sotto il modulo c'è davvero.
    moduloNumeri: opzioni.moduloSotto && lettura?.numeriDisponibili === true,
  });
  return { pronto: true, voci, lettura, canaliNonLetti: canali.isError, datiNonLetti: fondamenta.isError || lavoro.isError || lettura?.nonLette === true };
}
