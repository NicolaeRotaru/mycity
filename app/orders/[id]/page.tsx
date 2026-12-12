'use client';

import { useCallback, useEffect, useState, use } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase/client';
import DeliveryMap, { MapPoint } from '@/components/DeliveryMapLazy';
import SimpleQR from '@/components/SimpleQR';
import ConfettiBurst from '@/components/ConfettiBurst';
import { confirmDialog } from '@/components/ConfirmDialog';
import { formatPrice } from '@/lib/format';
import { nomeDellaRigaOrdine, fotoDellaRigaOrdine } from '@/lib/ordini/riga-ordine';
import { statoPosizioneRider, stimaArrivoMinuti, daQuantoTempo } from '@/lib/ordini/posizione-rider';
import { toast } from 'sonner';
import { riordina } from '@/lib/riordino';
import {
  BUYER_TIMELINE,
  BUYER_TIMELINE_RITIRO,
  etichettaPronto,
  ORDER_STATUS_ICON,
  ORDER_STATUS_LABEL,
  isPastStatus,
  isActiveStatus,
  type OrderStatus,
} from '@/lib/order-status';
import { OrderStatusBadge } from '@/components/ui/OrderStatusBadge';
import { LoadingState } from '@/components/ui/LoadingState';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ContactSheet, type ContactTarget } from '@/components/orders/ContactSheet';
import { friendlyError, apiErrorMessage } from '@/lib/errors';
import EmptyState from '@/components/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { trackOrderCanceled } from '@/lib/analytics/events';
import {
  Package, CheckCircle2, Star, Repeat, Undo2, AlertTriangle,
  Clock, XCircle, Check, MapPin, Phone, Store, Bike, Trash2, Banknote,
  LifeBuoy, MessageCircle, ArrowLeft, ShoppingBag,
} from 'lucide-react';
import { queryKeys } from '@/lib/queries/keys';
import { conFattorinoDellOrdine, conNegozioDellOrdine } from '@/lib/queries/negozio-dell-ordine';
// #92 — le miniature si chiedono gia' piccole al server
import { sizedImage } from '@/lib/image-url';
import caricatoreFotoRemote from '@/lib/image-loader';
import { caricatoreLogoNegozio } from '@/components/StoreAvatar';
import { cifraDellaVoce, fraseDelBonificoAMano, riepilogoOrdine, statoPagamento } from '@/lib/ordini/riepilogo-ordine';
import { fasciaLeggibile } from '@/lib/ordini/fascia-leggibile';
import { ETICHETTA_ADESSO } from '@/lib/quando-arriva';
import { statoDelReso, type RigaReso } from './stato-del-reso';
import { FUSO_PIACENZA } from '@/lib/tempo-piacenza';

type OrderRow = {
  id: string;
  total_price: number;
  shipping_cost: number;
  // Le quattro voci che compongono il totale e che il riepilogo non mostrava.
  delivery_fee_cents: number | null;
  discount_amount: number | null;
  wallet_applied_cents: number | null;
  pickup_in_store: boolean | null;
  delivery_slot?: string | null;
  delivery_status: OrderStatus;
  payment_status: string;
  payment_method: string | null;
  // L'elenco dei rimborsi scritti dal server: dentro ci sono i segni «bonifico:<cent>:<chiave>»
  // dei rimborsi in contanti (lib/stripe/elenco-dei-rimborsi.ts). Il cliente lo legge, non lo scrive.
  stripe_refund_id: string | null;
  created_at: string;
  accepted_at: string | null;
  ready_at: string | null;
  picked_up_at: string | null;
  delivered_at: string | null;
  delivery_full_name: string | null;
  delivery_phone: string | null;
  delivery_address: string | null;
  delivery_city: string | null;
  delivery_zip: string | null;
  delivery_notes: string | null;
  delivery_lat: number | null;
  delivery_lng: number | null;
  rider_lat: number | null;
  rider_lng: number | null;
  rider_position_updated_at: string | null;
  rider_id: string | null;
  seller: {
    store_name: string | null;
    store_logo: string | null;
    store_phone: string | null;
    store_address: string | null;
    store_lat: number | null;
    store_lng: number | null;
  } | null;
  rider: { full_name: string | null } | null;
  seller_id: string | null;
  order_items: {
    id: string;
    quantity: number;
    unit_price: number;
    product_id: string | null;
    // 27/8/2026 (R029) — la copia del nome e della foto del giorno dell'ordine:
    // il prodotto puo' cambiare nome o sparire, la ricevuta no.
    product_name: string | null;
    product_image: string | null;
    // 5/11/2026 — la variante comprata: serve al riepilogo e a «Ripeti ordine».
    variant_id?: string | null;
    variant_label?: string | null;
    products: { name: string; images: string[] | null } | null;
  }[];
};

const fetchOrder = async (id: string): Promise<OrderRow | null> => {
  const { data, error } = await supabase
    .from('orders')
    .select(`
      id, total_price, shipping_cost, delivery_fee_cents, discount_amount, wallet_applied_cents,
      pickup_in_store, delivery_slot, delivery_status, payment_status, payment_method, stripe_refund_id, refunded_amount_cents, created_at,
      accepted_at, ready_at, picked_up_at, delivered_at,
      delivery_full_name, delivery_phone, delivery_address, delivery_city, delivery_zip, delivery_notes,
      delivery_lat, delivery_lng,
      rider_lat, rider_lng, rider_position_updated_at, rider_id,
      seller_id,
      order_items (
        id, quantity, unit_price, product_id, product_name, product_image, variant_id, variant_label,
        products ( name, images )
      )
    `)
    .eq('id', id)
    .maybeSingle();
  // 110 — Prima qui c'era `if (error) return null`: un errore di rete o un
  // database lento diventavano «Ordine non trovato», cioè un messaggio che dice
  // alla persona una cosa falsa e senza rimedio. Non trovato e non raggiungibile
  // sono due cose diverse: la prima non ha ritentativo, la seconda sì.
  if (error) throw error;
  // 22/8/2026 — `.single()` trattava «nessuna riga» come un errore, e la
  // pagina finiva nel ramo del guasto di rete: «problema di collegamento» con
  // un «Riprova» che su un ordine inesistente non potra' mai funzionare.
  // Adesso «non trovato» torna `null` e va nel suo ramo, che c'e' gia'.
  if (!data) return null;
  // 18/10/2026 — Il negozio (nome, logo, telefono, indirizzo, punto sulla mappa)
  // arriva dalla vetrina pubblica, non da `profiles`: regge anche quando `profiles`
  // si chiude (lib/queries/negozio-dell-ordine.ts). Se la vetrina non risponde,
  // l'errore sale e la pagina offre «Riprova».
  const [conNegozio] = await conNegozioDellOrdine(
    supabase,
    [data as unknown as Omit<OrderRow, 'seller'>],
    'id, store_name, store_logo, store_phone, store_address, store_lat, store_lng',
  );
  // 31/10/2026 (migrazione 164) — Il nome del fattorino arriva dalla vista `nomi_pubblici`, non da
  // `profiles`: dopo la 161 l'aggancio a `profiles` tornava vuoto e la scheda diceva sempre «Il tuo rider».
  const [conFattorino] = await conFattorinoDellOrdine(supabase, [conNegozio]);
  return conFattorino as unknown as OrderRow;
};

/**
 * R01-006 — Il reclamo dell'ordine, come lo vede chi l'ha aperto (tabella `disputes`): quello aperto,
 * se c'è, se no il più recente. I titoli sono quelli della campanella dell'esito
 * (app/api/admin/disputes/[id]/resolve), che porta a questa pagina.
 * «Aperto» è quello che conta per il server: 'open' o 'under_review' (l'indice unico
 * disputes_one_open_per_order, migrations/063; il giro dei bonifici, OPEN_DISPUTE_STATUSES).
 */
type RigaReclamo = { status: string; created_at: string | null; resolution_notes?: string | null; refund_cents?: number | null };
const RECLAMO_TITOLO: Record<string, string> = {
  open: 'Reclamo aperto',
  under_review: 'Reclamo in esame',
  resolved_buyer: 'Reclamo risolto a tuo favore',
  resolved_seller: 'Reclamo risolto a favore del venditore',
  rejected: 'Reclamo respinto',
};
const reclamoAncoraAperto = (r: RigaReclamo) => r.status === 'open' || r.status === 'under_review';
function reclamoDaMostrare(righe: RigaReclamo[] | null | undefined): RigaReclamo | null {
  const noti = (righe ?? []).filter((r) => !!r && Object.prototype.hasOwnProperty.call(RECLAMO_TITOLO, r.status));
  if (noti.length === 0) return null;
  return noti.find(reclamoAncoraAperto)
    ?? [...noti].sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? ''))[0];
}

// Timestamp del singolo step della timeline (se registrato).
/** L'ora di una tappa, sull'orologio di Piacenza: giorno, mese, ore e minuti (i secondi non servono). */
const ORA_DELLA_TAPPA: Intl.DateTimeFormatOptions = {
  timeZone: FUSO_PIACENZA, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
};

const STEP_TIMESTAMP: Partial<Record<OrderStatus, keyof OrderRow>> = {
  ACCEPTED: 'accepted_at',
  READY: 'ready_at',
  PICKED_UP: 'picked_up_at',
  DELIVERED: 'delivered_at',
};

export default function BuyerOrderDetailPage(props: { params: Promise<{ id: string }> }) {
  const params = use(props.params);
  const { id } = params;
  const router = useRouter();
  const qc = useQueryClient();

  const { data: order, isLoading, isError, refetch } = useQuery({
    queryKey: queryKeys.orders.detail(id),
    queryFn: () => fetchOrder(id),
  });

  // Behavioral Scientist: gratifica immediata sul primo "ordine fatto".
  // Sessionstorage flag impostato dal checkout → confetti burst una volta sola.
  const [showConfetti, setShowConfetti] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (sessionStorage.getItem('mc_just_ordered') === '1') {
      sessionStorage.removeItem('mc_just_ordered');
      setShowConfetti(true);
    }
  }, []);

  // Bottom-sheet di contatto (rider / negozio / assistenza).
  const [contact, setContact] = useState<ContactTarget | null>(null);
  const chiudiContatto = useCallback(() => setContact(null), []);

  // Il pulsante «Ripeti ordine» mentre lavora: cortesia, non diga. La diga che
  // impedisce il doppio carrello sta dentro `riordina` (lib/riordino.ts).
  const [riordinoInCorso, setRiordinoInCorso] = useState(false);

  // Realtime subscription: aggiornamenti live dell'ordine (stato + posizione rider)
  useEffect(() => {
    const channel = supabase
      .channel(`order:${id}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'orders', filter: `id=eq.${id}` },
        () => refetch(),
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [id, refetch]);

  // Tutti gli hook DEVONO stare prima degli early return (Rules of Hooks)
  const status = order?.delivery_status;
  // 5/11/2026 (scheda 474, lato cliente) — Col ritiro in negozio il codice è quello che il negozio
  // verifica al bancone (confirm_pickup_by_seller legge order_delivery_codes), e un ritiro non passa
  // mai da PICKED_UP né da OUT_FOR_DELIVERY: il cliente lo vede da quando il negozio accetta.
  const ritiroInNegozio = !!order?.pickup_in_store;
  const showDeliveryCode = ritiroInNegozio
    ? status === 'ACCEPTED' || status === 'READY'
    : status === 'PICKED_UP' || status === 'OUT_FOR_DELIVERY';

  // 5/11/2026 — Se la lettura del codice cade lo si dice («Riprova») invece di farlo sparire, e
  // finché il fattorino è in strada e il codice non c'è si riprova da soli ogni 20 secondi.
  const {
    data: deliveryCode,
    isError: codiceNonLetto,
    refetch: rileggiCodice,
  } = useQuery({
    queryKey: queryKeys.orders.deliveryCode(id),
    enabled: showDeliveryCode,
    refetchInterval: (q) => (showDeliveryCode && !q.state.data?.code ? 20_000 : false),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('order_delivery_codes')
        .select('code, verified_at')
        .eq('order_id', id)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });

  // 1/11/2026 — I resi di questo ordine: senza, la richiesta inviata spariva dalla pagina e il
  // cliente ricompilava tutto. Se la lettura non riesce si mostra il pulsante di prima: il server
  // rifiuta comunque un secondo reso aperto.
  const { data: resi } = useQuery({
    queryKey: [...queryKeys.orders.detail(id), 'resi'],
    enabled: status === 'DELIVERED',
    // Si rilegge a ogni apertura: il cliente torna qui subito dopo aver inviato o ritirato
    // un reso, e la cache di 30 secondi gli mostrerebbe lo stato di prima.
    refetchOnMount: 'always',
    queryFn: async (): Promise<RigaReso[]> => {
      const { data, error } = await supabase
        .from('returns')
        .select('id, status, created_at')
        .eq('order_id', id)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data ?? []) as RigaReso[];
    },
  });
  const reso = statoDelReso(resi);

  // Il reclamo di questo ordine: la campanella dell'esito porta qui, e qui l'esito si deve leggere.
  // Se la lettura non riesce resta «Apri reclamo»: il server rifiuta comunque un secondo reclamo aperto.
  const { data: reclami } = useQuery({
    queryKey: [...queryKeys.orders.detail(id), 'reclami'],
    enabled: !!status,
    refetchOnMount: 'always',
    queryFn: async (): Promise<RigaReclamo[]> => {
      const { data, error } = await supabase
        .from('disputes')
        .select('status, created_at, resolution_notes, refund_cents')
        .eq('order_id', id);
      if (error) throw error;
      return (data ?? []) as RigaReclamo[];
    },
  });
  const reclamo = reclamoDaMostrare(reclami);

  const cancel = useMutation({
    mutationFn: async () => {
      // 21/8/2026 — Qui si chiamava `cancel_order` del database, che annulla e
      // rimette la merce a magazzino ma NON restituisce i soldi: un ordine
      // pagato con carta finiva annullato con l'incasso ancora a noi, e il
      // cliente leggeva «Niente addebiti». Il rimborso è una chiamata a Stripe
      // e le chiavi stanno sul server, quindi si passa da lì.
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch(`/api/orders/${id}/cancel`, {
        method: 'POST',
        headers: session?.access_token ? { authorization: `Bearer ${session.access_token}` } : {},
      });
      if (!res.ok) {
        // Il corpo di ApiErrors e' `{ ok:false, error:{ code, message } }` — `error` e' un OGGETTO,
        // non una stringa. `corpo.error || …` lo trovava truthy e ne faceva «[object Object]», che
        // poi `friendlyError` scarta (comincia per parentesi quadra) sostituendolo col generico.
        // Risultato: il cliente riprovava all'infinito una cosa che non poteva funzionare, e chi
        // aveva pagato in contanti non veniva mai mandato all'assistenza. `apiErrorMessage` sa
        // leggere tutte e due le forme.
        const corpo = await res.json().catch(() => ({}));
        throw new Error(apiErrorMessage(corpo, 'Impossibile annullare'));
      }
    },
    onSuccess: () => {
      trackOrderCanceled(id);
      qc.invalidateQueries({ queryKey: queryKeys.orders.detail(id) });
      qc.invalidateQueries({ queryKey: queryKeys.orders.all });
      toast.success('Ordine annullato');
    },
    onError: (err: unknown) => toast.error(friendlyError(err)),
  });

  if (isLoading) return <LoadingState />;
  // 110 — Errore di rete: si dice cos'è successo e si offre di riprovare.
  // 5/11/2026 — Solo se a schermo non c'è ancora niente: una rilettura caduta durante la consegna
  // (una ogni posizione del fattorino) non butta via l'ordine e il codice già mostrati.
  if (isError && !order) {
    return (
      <div className="container mx-auto py-12 max-w-2xl">
        <ErrorState
          title="Non riesco a caricare l'ordine"
          description="Sembra un problema di collegamento. L'ordine c'è: riprova."
          retry={() => { void refetch(); }}
        />
      </div>
    );
  }
  if (!order || !status) return <div className="container mx-auto py-12 max-w-2xl"><EmptyState icon={Package} title="Ordine non trovato" description="L'ordine non esiste o non hai i permessi per vederlo." ctaLabel="Tutti gli ordini" ctaHref="/orders" /></div>;

  const points: MapPoint[] = [];
  if (order.seller?.store_lat && order.seller?.store_lng) {
    points.push({ lat: order.seller.store_lat, lng: order.seller.store_lng, label: 'Negozio', color: 'indigo' });
  }
  if (order.delivery_lat && order.delivery_lng) {
    points.push({ lat: order.delivery_lat, lng: order.delivery_lng, label: 'Casa tua', color: 'rose' });
  }
  // Da quanto è ferma l'ultima posizione mandata dal fattorino. Da qui in poi
  // niente si mostra «come se fosse adesso» senza aver guardato questo.
  const posizioneRider = statoPosizioneRider({
    lat: order.rider_lat,
    lng: order.rider_lng,
    aggiornataIl: order.rider_position_updated_at,
  });

  if (
    order.rider_lat && order.rider_lng
    && status !== 'DELIVERED' && status !== 'CANCELED'
    // Un puntino sulla mappa si legge come «è qui adesso»: sopra la mezz'ora
    // non lo è più, e allora non si disegna.
    && posizioneRider.mostraPin
  ) {
    points.push({
      lat: order.rider_lat,
      lng: order.rider_lng,
      // Chi ascolta la pagina sente l'etichetta intera: ci mettiamo anche l'età.
      label: posizioneRider.fresca || posizioneRider.minuti == null
        ? 'Fattorino'
        : `Fattorino · ultima posizione ${daQuantoTempo(posizioneRider.minuti)}`,
      color: 'amber',
    });
  }

  const subtotal = order.order_items.reduce((s, it) => s + it.quantity * Number(it.unit_price), 0);
  // Il riepilogo mostrava tre righe e il totale non era la somma delle prime due: mancavano la
  // consegna MyCity, lo sconto del codice e il credito usato. Adesso ci sono, e la funzione dice
  // anche se tornano — perché delle righe che non fanno il totale sono peggio di poche righe.
  const riepilogo = riepilogoOrdine(order, Math.round(subtotal * 100));
  const pagamento = statoPagamento(order, riepilogo.totaleCentesimi);
  const isDelivered = status === 'DELIVERED';
  const isCancelled = status === 'CANCELED';
  const isCancellable = status === 'NEW';
  const riderPhase = order.rider_id && (status === 'PICKED_UP' || status === 'OUT_FOR_DELIVERY' || status === 'ASSIGNED');

  // Fra quanti minuti arriva. Il conto sta in lib/ordini/posizione-rider.ts, e
  // torna `null` — cioè nessun numero a schermo — anche quando le coordinate
  // ci sono ma sono vecchie: un «~4 min» calcolato su un puntino di mezz'ora fa
  // è una bugia detta al minuto.
  const riderEtaMin: number | null = stimaArrivoMinuti(
    { lat: order.rider_lat, lng: order.rider_lng, aggiornataIl: order.rider_position_updated_at },
    { lat: order.delivery_lat, lng: order.delivery_lng },
    { inViaggio: status === 'OUT_FOR_DELIVERY' },
  );

  // Stato hero: serif heading + sottotitolo coerenti con lo stato corrente.
  const HeroIcon = isDelivered ? CheckCircle2 : ORDER_STATUS_ICON[status];
  const heroTitle = isDelivered
    ? 'Ordine consegnato!'
    : isCancelled
    ? 'Ordine annullato'
    : status === 'NEW'
    ? 'Ordine inviato al negozio'
    : 'Ordine in corso';

  // Sottotitolo per-stato (frase, non solo la label del badge): comunica cosa
  // sta succedendo adesso. Nessuna data effettiva: lo schema non ha colonna ETA.
  const HERO_SUBTITLE: Partial<Record<OrderStatus, string>> = {
    NEW: 'Il negozio sta confermando il tuo ordine',
    ACCEPTED: 'Il negozio sta preparando il tuo ordine',
    READY: 'Pronto in negozio · un fattorino passa a prenderlo a breve',
    ASSIGNED: 'Un fattorino sta arrivando in negozio',
    PICKED_UP: 'Il fattorino ha ritirato il tuo ordine',
    OUT_FOR_DELIVERY: 'Il fattorino è in viaggio verso di te',
    DELIVERED: 'Consegnato — grazie!',
    CANCELED: 'Questo ordine è stato annullato',
    // R12-009 — Col ritiro in negozio acceso il fattorino non c'è: a ritirare va il cliente, col codice.
    ...(ritiroInNegozio
      ? { READY: 'Pronto in negozio · passa a ritirarlo e mostra il codice', DELIVERED: 'Ritirato — grazie!' }
      : {}),
  };
  const heroSub = HERO_SUBTITLE[status] ?? ORDER_STATUS_LABEL[status];
  const passiDelCliente = ritiroInNegozio ? BUYER_TIMELINE_RITIRO : BUYER_TIMELINE;
  const etichettaDelPasso = (passo: OrderStatus) =>
    passo === 'READY' ? etichettaPronto(ritiroInNegozio) : ORDER_STATUS_LABEL[passo];

  // "Consegna stimata": in OUT_FOR_DELIVERY usiamo l'ETA DERIVATA (rider→cliente)
  // se disponibile ("~N min"); altrimenti una finestra relativa coerente col copy
  // del marketplace. Niente orari assoluti finti: solo derivazioni reali.
  // Senza una posizione fresca non si promette un tempo: «In viaggio» è vero,
  // «In arrivo a breve» era una promessa che nessuno stava mantenendo.
  // Chi ha scelto una fascia programmata legge la sua fascia nel giorno vero, non «30-60 min».
  const fasciaDelCliente = order ? fasciaLeggibile(order) : null;
  const fasciaProgrammata = fasciaDelCliente && fasciaDelCliente !== ETICHETTA_ADESSO ? fasciaDelCliente : null;
  // 4/12/2026 — Sul ritiro in negozio la testata diceva «Consegna stimata · 30-60 min dalla conferma»:
  // la consegna non c'è, e chi la leggeva restava a casa ad aspettare un fattorino. (La parola del
  // ritiro qui è derivata dall'ordine, non dall'interruttore: si scrive a pezzi, «Ritiro» e «in
  // negozio», come vuole la guardia delle frasi del ritiro scritte a mano.)
  const etaLabel = ritiroInNegozio
    ? (isDelivered ? 'Ritirato' : isCancelled ? '—' : status === 'READY' ? 'Pronto in negozio' : 'In negozio, appena è pronto')
    : isDelivered
    ? 'Consegnato'
    : isCancelled
    ? '—'
    : status === 'OUT_FOR_DELIVERY'
    ? (riderEtaMin != null ? `~${riderEtaMin} min` : 'In viaggio')
    : fasciaProgrammata ?? '30-60 min dalla conferma';
  const etaCaption = ritiroInNegozio ? 'Ritiro' : isDelivered ? 'Stato consegna' : 'Consegna stimata';

  // Hint relativo "consegna stimata" da accepted_at/ready_at, quando sensato:
  // una volta accettato/pronto, una finestra indicativa relativa all'evento.
  // Derivato dai soli timestamp esistenti; omesso se mancano o stato terminale.
  const minutesSince = (iso: string | null): number | null =>
    iso ? Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000)) : null;
  const prepHint: string | null = (() => {
    if (isDelivered || isCancelled) return null;
    if (status === 'OUT_FOR_DELIVERY' && riderEtaMin != null) return null; // già coperto dal chip ETA
    // Niente stima perché la posizione è vecchia: al posto del numero si dice
    // da quanto è ferma. È l'unica cosa vera che sappiamo.
    if (status === 'OUT_FOR_DELIVERY' && posizioneRider.testo) return posizioneRider.testo;
    // 5/11/2026 — Con una fascia programmata le frasi della consegna immediata mentivano
    // («pronto entro ~30 min» sotto «sab 31/10 · 9:00–12:00»): vale la fascia.
    if (status === 'READY' || status === 'ASSIGNED' || status === 'PICKED_UP') {
      const m = minutesSince(order.ready_at);
      // Sul ritiro «in consegna a breve» non è vero: lo dice già la riga sotto il titolo.
      if (m == null || ritiroInNegozio) return null;
      return fasciaProgrammata ? 'Pronto in negozio · arriva nella tua fascia' : 'Pronto, in consegna a breve';
    }
    if (status === 'ACCEPTED') {
      const m = minutesSince(order.accepted_at);
      if (m == null) return null;
      return fasciaProgrammata ? 'Il negozio lo prepara per la tua fascia' : 'In preparazione · pronto entro ~30 min';
    }
    return null;
  })();

  // #113 — Una funzione sola per tutti e quattro i pulsanti «riordina»: chiede
  // prima di svuotare il carrello e rilegge i prezzi di adesso.
  const handleReorder = async () => {
    setRiordinoInCorso(true);
    try {
      const aggiunti = await riordina(
        order.order_items.map((it) => ({
          productId: it.product_id ?? '',
          name: nomeDellaRigaOrdine(it),
          variantId: it.variant_id ?? undefined,
          variantLabel: it.variant_label ?? undefined,
          prezzoStorico: Number(it.unit_price),
          image: fotoDellaRigaOrdine(it),
          quantity: it.quantity,
          sellerId: order.seller_id ?? undefined,
          storeName: order.seller?.store_name ?? undefined,
        })),
      );
      if (aggiunti > 0) router.push('/cart');
    } finally {
      setRiordinoInCorso(false);
    }
  };

  const orderRef = `#${order.id.slice(0, 6).toUpperCase()}`;

  return (
    <div className="container mx-auto px-4 py-6 max-w-5xl">
      <ConfettiBurst trigger={showConfetti} />

      <Link href="/orders" className="inline-flex items-center gap-1.5 py-2 text-sm font-medium text-ink-600 hover:text-ink-900">
        <ArrowLeft size={17} strokeWidth={2.2} aria-hidden /> Tutti gli ordini
      </Link>

      {/* 5/11/2026 — Chi usa il lettore di schermo sente quando cambia lo stato e quando compare
          il codice di consegna. Il testo cambia solo con lo stato e col codice, non con la
          posizione del fattorino: niente annunci ogni 30 secondi. */}
      <p role="status" aria-live="polite" className="sr-only">
        {`Stato dell'ordine: ${heroTitle}. ${heroSub}.`}
        {showDeliveryCode && deliveryCode?.code ? ` Codice di consegna: ${deliveryCode.code.split('').join(' ')}.` : ''}
      </p>

      {isError && (
        <div className="mt-1 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-accent-200 bg-accent-50 px-4 py-2 text-sm text-accent-900">
          <span>Non riesco ad aggiornare l&apos;ordine: quello che vedi può essere di qualche minuto fa.</span>
          <button type="button" onClick={() => { void refetch(); }} className="font-semibold underline">
            Riprova
          </button>
        </div>
      )}

      {/* HERO STATUS */}
      <Card variant="elevated" padding="lg" className="mt-1">
        <div className="flex flex-wrap items-center gap-4">
          <span
            className={`flex h-[60px] w-[60px] shrink-0 items-center justify-center rounded-full ${
              isDelivered ? 'bg-olive-100 text-olive-700'
              : isCancelled ? 'bg-red-50 text-red-600'
              : 'bg-primary-100 text-primary-700'
            }`}
          >
            <HeroIcon size={28} strokeWidth={2.2} aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="font-serif text-2xl font-bold text-ink-900">{heroTitle}</h1>
              <OrderStatusBadge status={status} size="sm" />
            </div>
            <p className="mt-1 text-sm text-ink-600">
              Ordine <strong>{orderRef}</strong> · {heroSub}
            </p>
          </div>
          <div className="text-right">
            <div className="text-xs font-bold uppercase tracking-label text-ink-500">{etaCaption}</div>
            <div className="text-base font-bold text-ink-900">{etaLabel}</div>
            {prepHint && <div className="mt-0.5 text-xs text-ink-500">{prepHint}</div>}
          </div>
        </div>
      </Card>

      {/* CALLOUT consegnato: recensione / ripeti / reso / reclamo */}
      {isDelivered && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border-2 border-olive-200 bg-olive-50 p-4">
          <p className="inline-flex items-center gap-1.5 text-sm font-medium text-olive-800">
            <CheckCircle2 size={16} strokeWidth={2.2} aria-hidden /> Ordine consegnato! Com&apos;è andata?
          </p>
          <div className="flex flex-wrap gap-2">
            <Link
              href={`/orders/${id}/review`}
              className="inline-flex items-center gap-1.5 rounded-lg bg-accent-400 px-4 py-2 text-sm font-semibold text-ink-900 hover:bg-accent-500"
            >
              <Star size={15} strokeWidth={2.2} aria-hidden /> Lascia recensione
            </Link>
            {/* L'icona passa dalla prop, non da uno <span> a mano: mentre il
                riordino lavora il pulsante mostra la rotellina al posto suo. */}
            <Button onClick={handleReorder} size="sm" icon={Repeat} loading={riordinoInCorso}>
              Ripeti ordine
            </Button>
            {reso && (
              <p role="status" className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-2 text-sm font-medium text-ink-700">
                <Undo2 size={15} strokeWidth={2.2} aria-hidden /> {reso.testo}
              </p>
            )}
            {/* Una richiesta aperta si vede e si puo' ancora ritirare: la pagina del reso
                ha «Ritira la richiesta», e finche' resta aperta un secondo reso non parte. */}
            {reso?.aperto && (
              <Link
                href={`/orders/${id}/return`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-cream-300 bg-white px-4 py-2 text-sm font-semibold text-ink-700 hover:bg-cream-50"
              >
                Vedi la richiesta
              </Link>
            )}
            {(!reso || reso.sePuoChiederne) && (
              <Link
                href={`/orders/${id}/return`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-cream-300 bg-white px-4 py-2 text-sm font-semibold text-ink-700 hover:bg-cream-50"
              >
                <Undo2 size={15} strokeWidth={2.2} aria-hidden /> Richiedi reso
              </Link>
            )}
            {/* Si nasconde solo mentre c'è un reclamo aperto (open / under_review): il server ne
                tiene uno aperto per ordine e ne accetta un altro dopo la chiusura. */}
            {!(reclamo && reclamoAncoraAperto(reclamo)) && (
              <Link
                href={`/orders/${id}/dispute`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-50"
              >
                <AlertTriangle size={15} strokeWidth={2.2} aria-hidden /> Apri reclamo
              </Link>
            )}
          </div>
        </div>
      )}

      {/* IL RECLAMO: stato ed esito, con il rimborso deciso e le note di chi l'ha chiuso. */}
      {reclamo && (
        <div role="status" className="mt-4 rounded-xl border-2 border-cream-300 bg-white p-4 text-sm text-ink-700">
          <p className="inline-flex items-center gap-1.5 font-semibold text-ink-900">
            <AlertTriangle size={15} strokeWidth={2.2} aria-hidden /> {RECLAMO_TITOLO[reclamo.status]}
          </p>
          <p className="mt-1">
            {reclamo.created_at ? `Aperto il ${new Date(reclamo.created_at).toLocaleDateString('it-IT', { timeZone: FUSO_PIACENZA })}. ` : ''}
            {reclamoAncoraAperto(reclamo)
              ? 'Ti scriviamo noi appena c\'è una decisione.'
              : reclamo.status === 'resolved_buyer' && reclamo.refund_cents
                ? `Rimborso deciso con il reclamo: ${formatPrice(reclamo.refund_cents / 100)}.`
                : ''}
          </p>
          {!reclamoAncoraAperto(reclamo) && reclamo.resolution_notes && (
            <p className="mt-1 whitespace-pre-line">{reclamo.resolution_notes}</p>
          )}
          <Link href={`/orders/${id}/dispute`} className="mt-2 inline-block font-semibold text-primary-700 hover:underline">
            Vedi il reclamo
          </Link>
        </div>
      )}

      {/* ANNULLAMENTO (solo NEW) */}
      {isCancellable && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border-2 border-accent-200 bg-accent-50 p-4">
          <p className="flex items-start gap-1.5 text-sm text-accent-900">
            <Clock size={15} strokeWidth={2.2} className="mt-0.5 shrink-0" aria-hidden />
            <span><strong>In attesa di conferma del negozio.</strong> Puoi annullare l&apos;ordine finché il negozio non lo accetta.</span>
          </p>
          {/* Il pulsante distruttivo passa dal pulsante di casa: così il rosso del
              pericolo è uno solo in tutto il sito (`variant="danger"`), e mentre
              l'annullamento è in corso si vede che sta lavorando. */}
          <Button
            variant="danger"
            icon={XCircle}
            loading={cancel.isPending}
            className="whitespace-nowrap rounded-lg"
            onClick={async () => {
              const ok = await confirmDialog({
                title: "Annullare l'ordine?",
                message: "Una volta annullato non potrai più recuperarlo. Il negozio verrà avvisato e i prodotti torneranno disponibili.",
                confirmLabel: 'Sì, annulla ordine',
                cancelLabel: 'No, mantieni',
                danger: true,
                icon: Trash2,
              });
              if (ok) cancel.mutate();
            }}
          >
            Annulla ordine
          </Button>
        </div>
      )}

      {isCancelled && (
        <div className="mt-4 flex items-center gap-1.5 rounded-xl border-2 border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <XCircle size={15} strokeWidth={2.2} aria-hidden /> Questo ordine è stato annullato.
        </div>
      )}

      {/* CODICE CONSEGNA (visibile quando rider sta arrivando)

          8/9/2026 — la sfumatura partiva da olive-500 (#7C8B5A): sotto il testo
          bianco fa 3,69, contro i 4,5 che servono a un testo. Le dieci pastiglie
          piene erano gia' state corrette, le sfumature no — nessuno guardava le
          fermate `from-`/`to-`. Adesso la fermata piu' chiara e' olive-600
          (4,78), e la prova il conto lo rifa' sui colori veri. */}
      {showDeliveryCode && !deliveryCode?.code && codiceNonLetto && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-accent-200 bg-accent-50 p-4 text-sm text-accent-900">
          <span>
            <strong>Non riesco a mostrarti il codice di consegna.</strong> {ritiroInNegozio ? 'Il negozio ne ha bisogno per darti la spesa.' : 'Il fattorino ne ha bisogno per chiudere la consegna.'}
          </span>
          <button type="button" onClick={() => { void rileggiCodice(); }} className="rounded-lg bg-white px-3 py-1.5 font-semibold">
            Riprova
          </button>
        </div>
      )}

      {showDeliveryCode && deliveryCode?.code && (
        <div className="mt-4 rounded-2xl bg-gradient-to-br from-olive-600 to-olive-700 p-6 text-white shadow-warm-lg">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold uppercase tracking-label text-olive-100">{ritiroInNegozio ? 'Codice da mostrare in negozio' : 'Codice consegna'}</p>
              {/* Il design system ammette due caratteri, Inter e Fraunces: `font-mono` ne portava
                  dentro un terzo, mai dichiarato, proprio sull'elemento piu' grande della pagina.
                  `tabular-nums` da' alle cifre la stessa larghezza — che e' il motivo per cui qui
                  serviva un monospaziato — restando in Inter. */}
              <p className="my-2 font-sans tabular-nums text-4xl font-extrabold tracking-[0.3em] sm:text-5xl">
                {deliveryCode.code}
              </p>
              <p className="text-sm text-olive-100">
                {deliveryCode.verified_at ? (
                  <span className="inline-flex items-center gap-1.5"><Check size={14} strokeWidth={3} aria-hidden /> Consegna confermata.</span>
                ) : (
                  ritiroInNegozio
                    ? 'Mostra questo codice (o il QR) al negozio quando ritiri. Senza questo codice, il negozio non può darti la spesa.'
                    : 'Mostra questo codice (o il QR) al fattorino quando arriva. Senza questo codice, il fattorino non può chiudere la consegna.'
                )}
              </p>
            </div>
            <div className="shrink-0 rounded-lg bg-white p-2">
              <SimpleQR value={deliveryCode.code} size={120} />
            </div>
          </div>
        </div>
      )}

      {/* DUE COLONNE: timeline + side rail */}
      <div className="mt-6 grid grid-cols-1 items-start gap-6 lg:grid-cols-[1.3fr_1fr]">
        {/* TIMELINE */}
        <Card variant="bordered" padding="lg">
          <h2 className="mb-4 font-serif text-lg font-bold text-ink-900">Stato dell&apos;ordine</h2>
          {isCancelled ? (
            <div className="text-sm text-red-700">Questo ordine è stato annullato.</div>
          ) : (
            <ol className="relative">
              {passiDelCliente.map((step, i) => {
                const past = isPastStatus(status, step);
                const active = isActiveStatus(status, step);
                const isLast = i === passiDelCliente.length - 1;
                const StepIcon = ORDER_STATUS_ICON[step];
                const tsKey = STEP_TIMESTAMP[step];
                const ts = tsKey ? (order[tsKey] as string | null) : null;
                return (
                  <li key={step} className="flex gap-3.5">
                    {/* Connettore + nodo */}
                    <div className="flex flex-col items-center" aria-hidden>
                      <span
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${
                          past
                            ? 'bg-olive-600 text-white'
                            : active
                            ? 'bg-primary-600 text-white ring-4 ring-primary-100'
                            : 'bg-cream-100 text-ink-400'
                        }`}
                      >
                        {past ? <Check size={16} strokeWidth={2.6} /> : <StepIcon size={16} strokeWidth={2.4} />}
                      </span>
                      {!isLast && (
                        <span className={`min-h-[26px] w-0.5 flex-1 ${past ? 'bg-olive-400' : 'bg-cream-300'}`} />
                      )}
                    </div>
                    {/* Testo: stato veicolato anche a parole (non solo via colore) */}
                    <div className="pb-5">
                      <p className={`text-base ${active ? 'font-bold' : 'font-semibold'} ${past || active ? 'text-ink-900' : 'text-ink-400'}`}>
                        {etichettaDelPasso(step)}
                      </p>
                      <p className="mt-0.5 text-sm text-ink-500">
                        {active ? (HERO_SUBTITLE[status] ?? 'In corso') : past ? 'Completato' : 'In attesa'}
                        {/* 12/11/2026 (R09-014) — L'ora di Piacenza, non quella del telefono: col fuso UTC le tappe uscivano un'ora indietro. */}
                        {ts && ` · ${new Date(ts).toLocaleString('it-IT', ORA_DELLA_TAPPA)}`}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </Card>

        {/* SIDE RAIL */}
        <div className="flex flex-col gap-4">
          {/* RIDER CARD — mappa live + contatto rider via bottom-sheet */}
          {riderPhase && (
            <Card variant="elevated" padding="none" className="overflow-hidden">
              {points.length > 0 && (
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cream-200 px-4 py-3">
                    <h2 className="inline-flex items-center gap-1.5 font-serif text-base font-bold text-ink-900">
                      <MapPin size={16} strokeWidth={2.2} aria-hidden /> Tracking in tempo reale
                    </h2>
                    {/* Prima qui c'era «● agg. 14:00»: un orario secco, che chi legge
                        alle 14:25 non confronta con l'orologio. Adesso c'è scritto da
                        quanto è ferma, e quando è vecchia il pallino non è più verde. */}
                    {posizioneRider.testo && (status === 'PICKED_UP' || status === 'OUT_FOR_DELIVERY') ? (
                      <span className={`text-xs ${posizioneRider.fresca ? 'text-olive-700' : 'text-ink-500'}`}>
                        ● {posizioneRider.testo}
                      </span>
                    ) : status === 'ASSIGNED' ? (
                      <span className="text-xs text-primary-700">● in arrivo al negozio</span>
                    ) : null}
                  </div>
                  <DeliveryMap points={points} className="z-0 h-44 w-full" />
                </div>
              )}
              <div className="flex items-center gap-3 px-4 py-3.5">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent-100 text-accent-700">
                  <Bike size={20} strokeWidth={2} aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <p className="truncate text-sm font-bold text-ink-900">{order.rider?.full_name ?? 'Il tuo fattorino'}</p>
                    {/* Chip ETA "~N min": backend-gated (nessuna colonna eta a backend).
                        Lo slot esiste e viene popolato solo se l'ETA è ricavabile;
                        in assenza di un valore reale, viene omesso (niente orari finti). */}
                    {riderEtaMin != null && (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-olive-100 px-2 py-0.5 text-[11px] font-bold text-olive-700">
                        <span className="h-1.5 w-1.5 rounded-full bg-olive-600" /> ~{riderEtaMin} min
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-ink-500">
                    {status === 'OUT_FOR_DELIVERY' ? 'In viaggio verso di te'
                      : status === 'PICKED_UP' ? 'Ha ritirato l\'ordine'
                      : 'In arrivo al negozio'}
                  </p>
                </div>
                {/* 1/11/2026 — Il pulsante si chiamava «Contatta il rider» ma chiamava il negozio:
                    il numero del fattorino l'ordine non lo ha. Adesso dice chi chiama davvero. */}
                {order.seller?.store_phone && (
                  <button
                    type="button"
                    onClick={() => setContact({
                      kind: 'store',
                      name: order.seller?.store_name ?? 'Il negozio',
                      sub: 'Il negozio che ha preparato l\'ordine',
                      phone: order.seller?.store_phone ?? null,
                      orderRef,
                    })}
                    aria-label="Chiama il negozio"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-cream-300 bg-white text-primary-700 hover:bg-cream-50"
                  >
                    <Phone size={17} strokeWidth={2.2} aria-hidden />
                  </button>
                )}
              </div>
            </Card>
          )}

          {/* RIEPILOGO + COD callout */}
          <Card variant="bordered" padding="lg">
            <h2 className="mb-3 font-serif text-lg font-bold text-ink-900">Riepilogo</h2>
            <div className="divide-y divide-cream-200">
              {order.order_items.map((it) => {
                const img = fotoDellaRigaOrdine(it);
                return (
                  <div key={it.id} className="flex items-center gap-2.5 py-2">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-cream-100">
                      {img ? (
                        (<Image src={sizedImage(img, 'thumb')} alt="" width={44} height={44} sizes="44px" loader={caricatoreFotoRemote} className="h-full w-full object-cover" />)
                      ) : <Package size={18} className="text-ink-400" aria-hidden />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 break-words text-sm font-semibold text-ink-900">{nomeDellaRigaOrdine(it)}</p>
                      {it.variant_label && <p className="text-xs text-ink-600">{it.variant_label}</p>}
                      <p className="text-xs text-ink-500">× {it.quantity}</p>
                    </div>
                    <span className="text-sm font-bold text-ink-900">{formatPrice(Number(it.unit_price) * it.quantity)}</span>
                  </div>
                );
              })}
            </div>
            <div className="mt-3 space-y-1 border-t border-cream-200 pt-3 text-sm">
              {riepilogo.voci.map((v) => (
                <div key={v.etichetta} className="flex justify-between">
                  <span className="text-ink-600">{v.etichetta}</span>
                  <span>
                    {cifraDellaVoce(v, (c) => formatPrice(c / 100))}
                  </span>
                </div>
              ))}
              <div className="flex justify-between border-t border-cream-300 pt-1 text-base font-bold"><span>Totale</span><span className="text-primary-800">{formatPrice(order.total_price)}</span></div>
              {/* Se le voci non fanno il totale non si fa finta di niente: una tabella che si
                  contraddice da sola, sotto gli occhi di chi ha appena pagato, è peggio di una
                  tabella incompleta. */}
              {!riepilogo.torna && (
                <p className="border-t border-cream-200 pt-1 text-xs text-ink-500">
                  Le voci qui sopra non fanno esattamente il totale
                  ({formatPrice(Math.abs(riepilogo.differenzaCentesimi) / 100)} di differenza).
                  Il totale è quello scritto sull&apos;ordine, ed è la cifra che vale.
                </p>
              )}
            </div>
            {/* Questo riquadro non aveva NESSUNA condizione: usciva anche su un ordine appena
                pagato con la carta, e diceva a quella persona che avrebbe dovuto pagare di nuovo
                in contanti. Adesso dipende da come è stato pagato davvero e da come è finito
                l'ordine (annullato o consegnato: niente «Paghi») — e se non si sa, non dice
                niente. La regola sta in statoPagamento. */}
            {pagamento.tipo === 'contanti-da-pagare' && (
              <div className="mt-3 flex items-center gap-2 rounded-lg bg-olive-50 px-3 py-2.5 text-sm font-medium text-olive-800">
                <Banknote size={16} strokeWidth={2.2} className="shrink-0 text-olive-700" aria-hidden />
                Paghi {formatPrice(pagamento.centesimi / 100)} in contanti al fattorino alla consegna.
              </div>
            )}
            {pagamento.tipo === 'contanti-al-banco' && (
              <div className="mt-3 flex items-center gap-2 rounded-lg bg-olive-50 px-3 py-2.5 text-sm font-medium text-olive-800">
                <Banknote size={16} strokeWidth={2.2} className="shrink-0 text-olive-700" aria-hidden />
                Paghi {formatPrice(pagamento.centesimi / 100)} in contanti in negozio, quando ritiri.
              </div>
            )}
            {pagamento.tipo === 'gia-pagato-con-carta' && (
              <div className="mt-3 flex items-center gap-2 rounded-lg bg-olive-50 px-3 py-2.5 text-sm font-medium text-olive-800">
                <Banknote size={16} strokeWidth={2.2} className="shrink-0 text-olive-700" aria-hidden />
                Già pagato con carta · {formatPrice(pagamento.centesimi / 100)}
                {pagamento.rimborsatoCentesimi ? ` · ${formatPrice(pagamento.rimborsatoCentesimi / 100)} già tornati sulla carta` : ''}. Al fattorino non devi niente.
              </div>
            )}
            {pagamento.tipo === 'rimborsato' && (
              <div className="mt-3 flex items-center gap-2 rounded-lg bg-cream-100 px-3 py-2.5 text-sm font-medium text-ink-700">
                <Banknote size={16} strokeWidth={2.2} className="shrink-0 text-ink-500" aria-hidden />
                Ordine rimborsato.
              </div>
            )}
            {/* 17/10/2026 — I contanti tornano con un bonifico fatto a mano: niente «Ordine
                rimborsato», niente «arrivato». La cifra è quella dei segni sull'ordine, cioè la
                sola parte in contanti. */}
            {pagamento.tipo === 'bonifico-a-mano' && (
              <div className="mt-3 flex items-center gap-2 rounded-lg bg-cream-100 px-3 py-2.5 text-sm font-medium text-ink-700">
                <Banknote size={16} strokeWidth={2.2} className="shrink-0 text-ink-500" aria-hidden />
                <span>
                  {fraseDelBonificoAMano(pagamento.centesimi, (c) => formatPrice(c / 100))}{' '}
                  <Link href="/contact" className="font-semibold text-primary-700 underline">
                    Vai ai Contatti
                  </Link>
                </span>
              </div>
            )}
          </Card>

          {/* NEGOZIO + INDIRIZZO */}
          <Card variant="bordered" padding="md">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-cream-100">
                {order.seller?.store_logo ? (
                  (<Image src={order.seller.store_logo} alt="" width={40} height={40} sizes="40px" loader={caricatoreLogoNegozio} className="h-full w-full object-contain" />)
                ) : <Store size={18} className="text-ink-400" aria-hidden />}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold text-ink-900">{order.seller?.store_name ?? '—'}</p>
                <p className="text-xs text-ink-500">Venditore</p>
              </div>
            </div>
            <div className="mt-2.5 flex items-start gap-2 text-sm text-ink-600">
              <MapPin size={15} strokeWidth={2.2} className="mt-0.5 shrink-0 text-primary-600" aria-hidden />
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {/* Col ritiro in negozio la spesa non arriva a casa: si dice dove ritirarla, non l'indirizzo del cliente. */}
                {ritiroInNegozio ? (
                  <>
                    <span className="font-medium text-ink-800">Ritiro in negozio</span>
                    {order.seller?.store_address ? <><br />{order.seller.store_address}</> : null}
                  </>
                ) : (
                  <>
                    {order.delivery_full_name && <span className="font-medium text-ink-800">{order.delivery_full_name}<br /></span>}
                    {order.delivery_address}, {order.delivery_zip} {order.delivery_city}
                  </>
                )}
                {order.delivery_notes && <span className="mt-1 block break-words italic text-ink-500 [overflow-wrap:anywhere]">Note: {order.delivery_notes}</span>}
              </span>
            </div>
            {fasciaLeggibile(order) && (
              <p className="mt-2 flex items-center gap-1.5 text-sm font-semibold text-ink-800">
                <Clock size={14} aria-hidden className="shrink-0 text-primary-600" /> Consegna: {fasciaLeggibile(order)}
              </p>
            )}
          </Card>

          {/* AZIONI */}
          <div className="flex flex-col gap-2.5">
            {isDelivered && (
              <Button variant="primary" size="lg" fullWidth icon={Repeat} onClick={handleReorder} loading={riordinoInCorso}>
                Ordina di nuovo
              </Button>
            )}
            <Button variant="secondary" fullWidth icon={ShoppingBag} href="/">
              Continua lo shopping
            </Button>
            <div className="flex gap-2.5">
              {order.seller?.store_phone && (
                <Button
                  variant="ghost"
                  fullWidth
                  icon={MessageCircle}
                  onClick={() => setContact({
                    kind: 'store',
                    name: order.seller?.store_name ?? 'Il negozio',
                    sub: 'Venditore',
                    phone: order.seller?.store_phone ?? null,
                    orderRef,
                  })}
                >
                  Contatta il negozio
                </Button>
              )}
              <Button variant="ghost" fullWidth icon={LifeBuoy} href="/faq">
                Serve aiuto?
              </Button>
            </div>
          </div>
        </div>
      </div>

      {contact && <ContactSheet target={contact} onClose={chiudiContatto} />}
    </div>
  );
}
