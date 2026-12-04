'use client';;
import { use, useEffect, useRef, useState } from "react";

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { supabase } from '@/lib/supabase/client';
import { toast } from 'sonner';
import { formatPrice, formatDate } from '@/lib/format';
import {
  COLONNA_ORARIO_DEL_PASSAGGIO,
  etichettaPronto,
  passaggioLecito,
  type OrderStatus,
} from '@/lib/order-status';
import { OrderStatusBadge } from '@/components/ui/OrderStatusBadge';
import OrderTimeline from '@/components/OrderTimeline';
import SimpleQR from '@/components/SimpleQR';
import { LoadingState } from '@/components/ui/LoadingState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Button } from '@/components/ui/Button';
import { friendlyError } from '@/lib/errors';
import { trackSellerOrderAccepted } from '@/lib/analytics/events';
import EmptyState from '@/components/EmptyState';
import { Package, CheckCircle2, X, Printer, Bike, Phone, MapPin, Clock, Banknote } from 'lucide-react';
import { queryKeys } from '@/lib/queries/keys';
import { conFattorinoDellOrdine } from '@/lib/queries/negozio-dell-ordine';
import { eSchemaIndietro } from '@/lib/db/migrazione-124';
import { useBottomSheetA11y } from '@/components/hooks/useBottomSheetA11y';
import { cifraDellaVoce, riepilogoOrdine } from '@/lib/ordini/riepilogo-ordine';
import { nomeDellaRigaOrdine, fotoDellaRigaOrdine } from '@/lib/ordini/riga-ordine';
import { fasciaLeggibile } from '@/lib/ordini/fascia-leggibile';
import { LETTURA_ORDINI_DEL_NEGOZIO, rigaScadenzaPerIlNegozio } from '@/lib/ordini/scadenza-accettazione';
import ReturnRequestCard, { type ReturnRow } from '@/components/seller/ReturnRequestCard';

/**
 * 30/10/2026 (ondata 24) — Gli orari del negozio, letti insieme all'ordine (`seller:profiles(store_hours)`):
 * senza, la riga «entro quando accettare» diceva la fine della fascia («entro le 16:30») invece
 * dell'ultimo ritiro possibile («entro le 12:45»). PostgREST dà un oggetto, o una lista di uno.
 */
function orariDelNegozio(riga: object): unknown {
  const negozio = (riga as { seller?: unknown }).seller;
  const uno = Array.isArray(negozio) ? negozio[0] : negozio;
  return (uno as { store_hours?: unknown } | null | undefined)?.store_hours;
}

/**
 * 31/10/2026 — L'ORA DELLA RIGA «ENTRO QUANDO ACCETTARE» E' QUELLA DELL'OROLOGIO, NON DELL'ULTIMA LETTURA.
 *
 * La riga si scriveva con l'ora dell'ultima lettura: alla riapertura del telefono restava quella
 * vecchia finche' la rilettura non arrivava, fino al giro dopo con la pagina aperta, e senza rete
 * per sempre (venerdi' sera diceva ancora «entro le 12:00 di domani» sabato mattina). Qui l'ora si
 * riguarda da sola ogni 15 secondi e appena la pagina torna visibile, senza aspettare il database.
 */
const OGNI_QUANTO_SI_RIGUARDA_L_ORA_MS = 15_000;
function useOraCheCorre(): number {
  const [adesso, setAdesso] = useState(() => Date.now());
  useEffect(() => {
    const guarda = () => setAdesso(Date.now());
    const suVisibilita = () => { if (document.visibilityState === 'visible') guarda(); };
    const id = setInterval(guarda, OGNI_QUANTO_SI_RIGUARDA_L_ORA_MS);
    document.addEventListener('visibilitychange', suVisibilita);
    window.addEventListener('focus', guarda);
    window.addEventListener('pageshow', guarda);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', suVisibilita);
      window.removeEventListener('focus', guarda);
      window.removeEventListener('pageshow', guarda);
    };
  }, []);
  return adesso;
}

type OrderRow = {
  id: string;
  user_id: string;
  total_price: number;
  shipping_cost: number;
  delivery_status: OrderStatus;
  pickup_in_store?: boolean | null;
  payment_method?: string | null;
  // Le tre voci che compongono il totale e che il riepilogo del negoziante non mostrava.
  delivery_fee_cents?: number | null;
  discount_amount?: number | null;
  wallet_applied_cents?: number | null;
  // La fascia scelta in cassa («Domani · 9:00–12:00»): a schermo passa da fasciaLeggibile.
  delivery_slot?: string | null;
  created_at: string;
  accepted_at: string | null;
  ready_at: string | null;
  picked_up_at: string | null;
  delivered_at: string | null;
  canceled_at: string | null;
  delivery_full_name: string | null;
  delivery_phone: string | null;
  delivery_address: string | null;
  delivery_city: string | null;
  delivery_zip: string | null;
  delivery_notes: string | null;
  rider_id: string | null;
  rider: { full_name: string | null } | null;
  order_items: {
    id: string;
    quantity: number;
    unit_price: number;
    // 27/8/2026 (R029) — la copia del nome e della foto del giorno dell'ordine.
    product_name: string | null;
    product_image: string | null;
    // La variante scelta («Taglia M»): la scheda del reso la scrive in «Cosa torna».
    variant_label?: string | null;
    products: { name: string; images: string[] | null } | null;
  }[];
};

/** R06-014 — Gli stati in cui la consegna è in mano al fattorino: da preso in carico a in strada. */
const STATI_DEL_FATTORINO: readonly string[] = ['ASSIGNED', 'PICKED_UP', 'OUT_FOR_DELIVERY'];

function isCod(method: string | null | undefined): boolean {
  const m = (method ?? '').toLowerCase();
  return m === 'cod' || m === 'cash';
}

/** Modale di rifiuto con motivo (sostituisce il prompt() nativo). Riusa la stessa mutation. */
function RejectDialog({
  open, pending, onCancel, onConfirm,
}: {
  open: boolean;
  pending: boolean;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState('');
  // 26/11/2026 — IL FRENO DEL DOPPIO TOCCO È SINCRONO.
  // `pending` arriva al pulsante dopo un giro di disegno: col doppio tocco sul telefono il
  // secondo clic partiva prima, e le richieste erano due. Il riferimento si accende al primo
  // clic e si spegne quando la richiesta finisce (se è caduta si può riprovare) o quando il
  // riquadro si riapre.
  const partitoRef = useRef(false);
  useEffect(() => { if (open) { setReason(''); partitoRef.current = false; } }, [open]);
  useEffect(() => { if (!pending) partitoRef.current = false; }, [pending]);
  const conferma = () => {
    if (partitoRef.current || pending) return;
    partitoRef.current = true;
    onConfirm(reason.trim());
  };
  // 31/10/2026 — Si dichiara modale, quindi si comporta da modale: Esc, Tab che resta dentro e
  // fuoco che torna su «Rifiuta» alla chiusura, dallo stesso hook degli altri pannelli (regola in
  // useBottomSheetA11y). Il pulsante di partenza si prende prima che il fuoco entri nel riquadro.
  // Niente autoFocus sul motivo: lo spostava prima che si potesse ricordare da dove si partiva;
  // il fuoco sul motivo lo mette l'hook, che lo trova per primo.
  const boxRef = useRef<HTMLDivElement | null>(null);
  const daDoveRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (open && document.activeElement instanceof HTMLButtonElement) daDoveRef.current = document.activeElement;
  }, [open]);
  useBottomSheetA11y(open, boxRef, daDoveRef, onCancel);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-[100] flex items-end justify-center bg-black/60 backdrop-blur-sm animate-fadeIn sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="reject-title"
    >
      {/* Il velo: un tocco fuori chiude, come Esc (che lo fa già l'hook). È nascosto
          al lettore di schermo, che chiude con Esc o con «Annulla». */}
      <div aria-hidden="true" className="absolute inset-0" onClick={onCancel} />
      <div
        ref={boxRef}
        className="relative w-full overflow-hidden rounded-t-3xl bg-white shadow-warm-xl animate-slideUp sm:w-auto sm:min-w-[440px] sm:max-w-md sm:rounded-2xl sm:animate-popIn"
      >
        <div className="h-1.5 bg-gradient-to-r from-secondary-600 via-primary-600 to-accent-500" />
        <div className="px-6 pb-2 pt-6">
          <h2 id="reject-title" className="font-serif text-xl font-extrabold text-ink-900">
            Rifiutare l&apos;ordine?
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-ink-500">
            Il motivo sarà visibile al cliente. L&apos;azione non è reversibile.
          </p>
          <label htmlFor="reject-reason" className="mt-4 block text-xs font-semibold text-ink-600">Motivo del rifiuto (opzionale)</label>
          <textarea
            id="reject-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
            placeholder="Es. prodotto esaurito, fuori zona di consegna…"
            className="mt-1.5 w-full resize-none rounded-xl border border-cream-300 px-3 py-2.5 text-sm text-ink-900 focus-visible:ring-2 focus-visible:ring-primary-700 focus:outline-none"
          />
        </div>
        <div className="grid grid-cols-2 gap-3 px-6 pb-6 pt-4">
          <Button variant="secondary" onClick={onCancel} disabled={pending}>Annulla</Button>
          <Button variant="danger" icon={X} loading={pending} onClick={conferma}>
            Rifiuta ordine
          </Button>
        </div>
      </div>
    </div>
  );
}

export default function SellerOrderDetailPage(props: { params: Promise<{ id: string }> }) {
  const params = use(props.params);
  const { id } = params;
  const qc = useQueryClient();
  const [rejectOpen, setRejectOpen] = useState(false);
  const [codiceRitiro, setCodiceRitiro] = useState('');

  const { data: order, isLoading, isError, refetch, dataUpdatedAt, errorUpdatedAt } = useQuery({
    queryKey: queryKeys.seller.order(id),
    queryFn: async () => {
      const sel = (pay: string) => `
          id, user_id, total_price, shipping_cost, delivery_status, pickup_in_store, delivery_slot,${pay} created_at,
          accepted_at, ready_at, picked_up_at, delivered_at, canceled_at,
          delivery_full_name, delivery_phone, delivery_address, delivery_city, delivery_zip, delivery_notes,
          rider_id,
          seller:profiles!orders_seller_id_fkey ( store_hours ),
          order_items (
            id, quantity, unit_price, product_name, product_image, variant_label,
            products ( name, images )
          )
        `;
      // payment_method serve per la riga "Pagamento" + nota contanti, e le tre voci di prezzo
      // servono al riepilogo, che senza non torna. Se una di queste colonne non è (ancora)
      // presente in questo ambiente, ricadiamo sulla select senza romperci — e in quel caso il
      // riepilogo lo dichiara invece di mostrare voci che non fanno il totale.
      // «Non trovato» e «non raggiungibile» sono due cose diverse: `.maybeSingle()` fa tornare
      // `null` quando la riga non c'e', cosi' l'ordine mancante finisce nel suo ramo e il guasto
      // di rete resta un errore vero, con il suo «Riprova». Con `.single()` erano la stessa cosa.
      // 31/10/2026 (migrazione 164) — Il nome del fattorino arriva dalla vista `nomi_pubblici`, non
      // da `profiles`: dopo la 161 il negozio legge solo la propria riga, e qui c'era sempre
      // «Rider assegnato». Gli orari (`seller:profiles`) restano: sono la riga del negozio stesso.
      const conFattorino = async (riga: unknown): Promise<OrderRow | null> =>
        riga ? ((await conFattorinoDellOrdine(supabase, [riga as OrderRow]))[0] as OrderRow) : null;
      const withPay = await supabase
        .from('orders')
        .select(sel(' payment_method, delivery_fee_cents, discount_amount, wallet_applied_cents,'))
        .eq('id', id)
        .maybeSingle();
      if (!withPay.error) return conFattorino(withPay.data);
      // 31/10/2026 — Si ripiega SOLO se manca una colonna. Su un guasto qualsiasi (rete, tempo
      // scaduto 57014) la lettura senza `payment_method` faceva leggere un ordine in contanti come
      // «Carta (online)» e la consegna come gratuita: un guasto resta un guasto, col suo «Riprova».
      if (!eSchemaIndietro(withPay.error)) throw withPay.error;
      const fallback = await supabase.from('orders').select(sel('')).eq('id', id).maybeSingle();
      if (fallback.error) throw fallback.error;
      return conFattorino(fallback.data);
    },
    refetchInterval: 30_000,
    // Al ritorno sul telefono si rilegge subito: la riga «entro quando accettare» usa l'ora della lettura.
    ...LETTURA_ORDINI_DEL_NEGOZIO,
  });
  // 30/10/2026 — «Entro quando accettare» si scrive con l'ora dell'ultima lettura: React Query
  // ridisegna solo se cambia quello che la pagina legge, e coi dati uguali la riga restava ferma
  // all'ora in cui la pagina si era aperta (sabato mattina diceva ancora «entro le 12:00 di domani»).
  const adesso = useOraCheCorre();
  const lettoAlle = new Date(Math.max(adesso, dataUpdatedAt || 0, errorUpdatedAt || 0));

  // Codice ritiro: visibile solo al seller (RLS lo limita ai propri ordini)
  const letturaCodice = useQuery({
    queryKey: queryKeys.seller.pickupCode(id),
    enabled: !!order && ['ACCEPTED', 'READY', 'ASSIGNED'].includes(order.delivery_status),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('order_pickup_codes')
        .select('code, verified_at')
        .eq('order_id', id)
        .maybeSingle();
      // Il codice di ritiro è quello che il negoziante legge al fattorino. Con l'errore ingoiato
      // «non l'ho letto» diventa «non c'è nessun codice», e la consegna si ferma sul bancone.
      if (error) throw error;
      return data;
    },
  });
  const pickupCode = letturaCodice.data;

  // Eventuale richiesta di reso collegata a quest'ordine (UI venditore).
  const letturaReso = useQuery({
    queryKey: queryKeys.seller.returnForOrder(id),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('returns')
        .select('id, status, reason, notes, photo_urls, refund_amount_cents, decision_notes, created_at, order_item_id, decided_at')
        .eq('order_id', id)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      // Con l'errore ingoiato una richiesta di reso aperta sparisce dalla pagina dell'ordine: il
      // negoziante non la vede, non risponde, e il cliente resta senza risposta.
      if (error) throw error;
      return data;
    },
  });
  const returnRow = letturaReso.data;

  // 28/8/2026 — IL RIFIUTO PASSA DAL SERVER, PERCHE' DEVE RESTITUIRE I SOLDI.
  //
  // Prima questo pulsante chiamava `seller_reject_order` del database: ordine
  // annullato, merce a magazzino, e l'addebito sulla carta del cliente lasciato
  // dov'era. Il rimborso e' una chiamata a Stripe e le chiavi stanno sul
  // server, quindi dal database non si poteva fare. Ora la rotta fa la stessa
  // cosa dell'annullamento del cliente: rimborsa, poi annulla.
  //
  // 26/11/2026 — Un 409 «Ordine già annullato» non è un errore: l'ordine è già dove il negoziante
  // lo voleva (di solito l'ha annullato la prima delle due richieste di un doppio tocco). Niente
  // avviso rosso, e dopo un rifiuto riuscito niente di più. Ogni altro rifiuto, compreso il 409
  // «è cambiato nel frattempo», resta un errore che lo dice.
  const rifiutoRiuscitoRef = useRef(false);
  const reject = useMutation({
    mutationFn: async (reason?: string): Promise<'rifiutato' | 'gia_annullato'> => {
      const res = await fetch(`/api/seller/orders/${id}/reject`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ reason: reason ?? null }),
      });
      const r = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: { message?: string } };
      if (res.status === 409 && r.error?.message === 'Ordine già annullato') return 'gia_annullato';
      if (!res.ok || !r.ok) throw new Error(r.error?.message ?? 'Impossibile rifiutare');
      return 'rifiutato';
    },
    onSuccess: (esito) => {
      setRejectOpen(false);
      qc.invalidateQueries({ queryKey: queryKeys.seller.order(id) });
      qc.invalidateQueries({ queryKey: queryKeys.seller.orders });
      if (esito === 'rifiutato') {
        rifiutoRiuscitoRef.current = true;
        toast.success('Ordine rifiutato', { id: `rifiuto-${id}` });
      } else if (!rifiutoRiuscitoRef.current) {
        toast('Ordine già annullato', { id: `rifiuto-${id}` });
      }
    },
    onError: (err: unknown) => toast.error(friendlyError(err)),
  });

  const transition = useMutation({
    // 27/8/2026 (R015) — Via il parametro che portava il nome della colonna
    // dell'orario, come era gia' stato fatto sulla pagina del fattorino:
    // lasciava scrivere al BROWSER il nome di una colonna e il suo valore, col
    // nome passato dal punto in cui si preme il pulsante. Oggi il database para
    // il colpo (accetta solo le colonne del suo elenco), ma due pagine gemelle
    // riparate in modo diverso sono la firma del difetto che poi torna. Adesso
    // la colonna la decide lo stato d'arrivo.
    mutationFn: async (params: { newStatus: OrderStatus }) => {
      if (!order) throw new Error('Ordine non caricato');
      const update: Record<string, unknown> = { delivery_status: params.newStatus };
      const colonnaOrario = COLONNA_ORARIO_DEL_PASSAGGIO[params.newStatus];
      if (colonnaOrario) update[colonnaOrario] = new Date().toISOString();

      // 6/9/2026 — «STATO AGGIORNATO» ANCHE QUANDO IL DATABASE NON AVEVA
      // CAMBIATO NIENTE.
      //
      // Con le regole di riga (RLS) una riga che non si ha piu' il diritto di
      // toccare NON produce un errore: la scrittura ne tocca zero e torna
      // pulita. Il fattorino a cui l'ordine e' stato riassegnato premeva «In
      // consegna», leggeva il messaggio verde e se ne andava; al ricaricamento
      // l'ordine spariva senza spiegazione, e il cliente non aveva ricevuto
      // niente. `.select()` fa tornare le righe toccate davvero: zero righe
      // vuol dire che non e' stato fatto niente, e va detto.
      const { data: righeToccate, error } = await supabase
        .from('orders')
        .update(update)
        .eq('id', order.id)
        .select('id');
      if (error) throw error;
      if (!righeToccate || righeToccate.length === 0) {
        // Rileggi lo stato vero: senza, il pulsante resta com'era e il prossimo
        // tocco ridà lo stesso errore.
        qc.invalidateQueries({ queryKey: queryKeys.seller.order(id) });
        qc.invalidateQueries({ queryKey: queryKeys.seller.orders });
        throw new Error("Non ho potuto aggiornare l'ordine: è cambiato nel frattempo. Ricarica la pagina.");
      }

      // Notifica il buyer del cambio stato
      if (order.user_id) {
      // #44 — Qui c'era una chiamata a `notify()` dal browser. Non ha mai
      // funzionato: la tabella delle notifiche non ha nessuna regola che
      // permetta a una persona di scriverne una a un'altra, quindi il database
      // rifiutava e la funzione si mangiava l'errore. Sembrava fatto e non era
      // fatto. La notifica vera la scrive il trigger sul cambio di stato
      // dell'ordine (migrazione 086), lato server, dove i permessi ci sono.
      }
    },
    onSuccess: (_data, params) => {
      if (params.newStatus === 'ACCEPTED' && order) trackSellerOrderAccepted(order.id);
      qc.invalidateQueries({ queryKey: queryKeys.seller.order(id) });
      qc.invalidateQueries({ queryKey: queryKeys.seller.orders });
      toast.success('Stato aggiornato');
    },
    onError: (err: unknown) => toast.error(friendlyError(err)),
  });

  /**
   * #154 — IL RITIRO IN NEGOZIO NON ARRIVAVA MAI A «CONSEGNATO».
   *
   * L'unico modo di chiudere un ordine era il bottone del fattorino, e su un
   * ritiro il fattorino non c'è. L'ordine restava in «pronto» per sempre: il
   * negoziante consegnava la merce a mano, incassava zero e vedeva il
   * pagamento fermo all'infinito; il cliente vedeva «in corso» e non poteva
   * nemmeno lasciare una recensione, che pretende un ordine consegnato.
   *
   * Il codice è lo stesso che il cliente mostrerebbe al fattorino: sul ritiro
   * lo mostra al negoziante. Cinque errori e si blocca per un quarto d'ora,
   * come per le consegne.
   */
  const confermaRitiro = useMutation({
    mutationFn: async (codice: string) => {
      const { data, error } = await supabase.rpc('confirm_pickup_by_seller', {
        p_order_id: id,
        p_code: codice.trim(),
      });
      if (error) throw error;
      const esito = data as { ok?: boolean; reason?: string } | null;
      if (!esito?.ok) {
        const motivi: Record<string, string> = {
          WRONG_CODE: 'Codice sbagliato. Fattelo rileggere dal cliente.',
          LOCKED: 'Troppi tentativi sbagliati: riprova fra un quarto d\u2019ora.',
          FORBIDDEN: 'Questo ordine non è del tuo negozio.',
          NOT_PICKUP: 'Questo ordine non è un ritiro in negozio: lo chiude il fattorino.',
          WRONG_STATUS: 'L\u2019ordine non è ancora pronto.',
          ORDER_NOT_FOUND: 'Ordine non trovato.',
        };
        throw new Error(motivi[esito?.reason ?? ''] ?? 'Non è stato possibile chiudere il ritiro.');
      }
    },
    onSuccess: () => {
      setCodiceRitiro('');
      qc.invalidateQueries({ queryKey: queryKeys.seller.order(id) });
      qc.invalidateQueries({ queryKey: queryKeys.seller.orders });
      toast.success('Ritiro confermato: ordine consegnato');
    },
    onError: (err: unknown) => toast.error(friendlyError(err)),
  });

  /**
   * 28/11/2026 (onda 3, R18-005) — LA MERCE TORNATA IN NEGOZIO LA RIMETTE IN VENDITA IL NEGOZIO.
   * Col «cliente assente» (e con l'annullo di un ordine già ritirato) la merce è ancora col fattorino:
   * l'annullo non la rimette in vendita, altrimenti un altro cliente la compra mentre è nel suo zaino.
   * Quando arriva in negozio, la rimette il negoziante da qui, una volta sola
   * (app/api/seller/orders/[id]/merce-rientrata). Se la domanda non riesce il pulsante non compare.
   */
  const ordineAnnullato = order?.delivery_status === 'CANCELED';
  const { data: merceDaRimettere } = useQuery({
    queryKey: [...queryKeys.seller.order(id), 'merce-rientrata'],
    enabled: ordineAnnullato,
    queryFn: async (): Promise<boolean> => {
      const res = await fetch(`/api/seller/orders/${id}/merce-rientrata`, { cache: 'no-store' });
      if (!res.ok) return false;
      const r = (await res.json().catch(() => ({}))) as { daRimettere?: boolean };
      return r.daRimettere === true;
    },
  });
  const rimettiInVendita = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/seller/orders/${id}/merce-rientrata`, { method: 'POST' });
      const r = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: { message?: string } };
      if (!res.ok || !r.ok) throw new Error(r.error?.message ?? 'Non sono riuscito a rimettere la merce in vendita');
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [...queryKeys.seller.order(id), 'merce-rientrata'] });
      toast.success('Merce di nuovo in vendita');
    },
    onError: (err: unknown) => toast.error(friendlyError(err)),
  });

  if (isLoading) return <LoadingState />;
  // Se la lettura fallisce, il negoziante leggeva «Ordine non trovato» su un ordine che ha appena
  // incassato, e non aveva nessun modo di riprovare: se non accetta in tempo, l'ordine scade.
  // Adesso il guasto di rete dice cos'e' successo e offre il «Riprova» — come la pagina gemella
  // del cliente (app/orders/[id]/page.tsx), riparata prima solo da un lato.
  // La pagina d'errore solo se l'ordine non è mai arrivato: se c'era già, resta a
  // schermo con un avviso (la rilettura allo sblocco del telefono cade spesso).
  if (isError && !order) {
    return (
      <ErrorState
        title="Non riesco a caricare l'ordine"
        description="Sembra un problema di collegamento. L'ordine c'e': riprova."
        retry={() => { void refetch(); }}
        backHref="/seller/orders"
        backLabel="Tutti gli ordini"
      />
    );
  }
  if (!order) return <EmptyState icon={Package} title="Ordine non trovato" description="L'ordine non esiste o non hai i permessi per vederlo." ctaLabel="Tutti gli ordini" ctaHref="/seller/orders" />;

  const subtotal = order.order_items.reduce((s, it) => s + it.quantity * Number(it.unit_price), 0);
  const cod = isCod(order.payment_method);
  const riepilogo = riepilogoOrdine(order, Math.round(subtotal * 100));

  // Il codice «da mostrare al rider» serve solo alle consegne: su un ritiro in
  // negozio il codice giusto è quello che il cliente legge al negoziante, e
  // mostrare questo lo farebbe digitare nel riquadro sbagliato.
  const vuoleIlCodice = ['ACCEPTED', 'READY', 'ASSIGNED'].includes(order.delivery_status) && !order.pickup_in_store;
  const showPickupCode = vuoleIlCodice && pickupCode?.code;
  const codiceIllegibile = vuoleIlCodice && letturaCodice.isError && !pickupCode;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/seller/orders" className="text-sm text-primary-700 hover:underline">← Tutti gli ordini</Link>
          <h1 className="mt-1 font-serif text-2xl font-extrabold text-ink-900">
            Ordine #{order.id.slice(0, 6).toUpperCase()}
          </h1>
          <p className="text-sm text-ink-500">{formatDate(order.created_at)}</p>
          {fasciaLeggibile(order) && (
            <p className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-ink-900">
              <Clock size={14} aria-hidden className="shrink-0 text-primary-600" /> Consegna: {fasciaLeggibile(order)}
            </p>
          )}
          {/* 30/10/2026 — Entro quando accettare: la stessa riga dell'email «Nuovo ordine». */}
          {/* L'ora è quella dell'ultima lettura (ogni 30 secondi), non quella in cui la pagina si è aperta. */}
          {order.delivery_status === 'NEW' && rigaScadenzaPerIlNegozio(order, lettoAlle, orariDelNegozio(order)) && (
            <p className="mt-1 text-sm font-semibold text-primary-700">{rigaScadenzaPerIlNegozio(order, lettoAlle, orariDelNegozio(order))}</p>
          )}
        </div>
        <div className="flex items-center gap-2">
          {cod && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-olive-50 px-3 py-1 text-xs font-semibold text-olive-700 ring-1 ring-inset ring-olive-200">
              <Banknote size={14} aria-hidden /> Contanti
            </span>
          )}
          <OrderStatusBadge status={order.delivery_status} />
        </div>
      </div>
      <OrderTimeline
        status={order.delivery_status}
        createdAt={order.created_at}
        acceptedAt={order.accepted_at}
        readyAt={order.ready_at}
        pickedUpAt={order.picked_up_at}
        deliveredAt={order.delivered_at}
        canceledAt={order.canceled_at}
        ritiroInNegozio={order.pickup_in_store}
      />
      {isError && (
        <div role="status" className="bg-white border border-secondary-200 rounded-xl p-4 text-sm text-ink-700 flex flex-wrap items-center justify-between gap-2">
          <span>Non riesco ad aggiornare l&apos;ordine: quello che vedi è dell&apos;ultima lettura riuscita.</span>
          <Button variant="secondary" onClick={() => { void refetch(); }}>Riprova</Button>
        </div>
      )}
      {/* RICHIESTA DI RESO */}
      {letturaReso.isError && !returnRow && (
        <div role="alert" className="bg-white border border-secondary-200 rounded-xl p-4 text-sm text-ink-700 flex flex-wrap items-center justify-between gap-2">
          <span>Non riesco a leggere se c&apos;è una richiesta di reso su questo ordine.</span>
          <Button variant="secondary" onClick={() => { void letturaReso.refetch(); }}>Riprova</Button>
        </div>
      )}
      {returnRow && (
        <ReturnRequestCard
          ret={returnRow as unknown as ReturnRow}
          orderTotal={Number(order.total_price)}
          // 26/11/2026 — Le righe dicono quale articolo torna e quanto vale: senza, la scheda
          // proponeva il totale dell'ordine anche per un articolo solo.
          righe={order.order_items}
          scontoCents={Math.round(Number(order.discount_amount ?? 0) * 100)}
          onDecided={() => {
            qc.invalidateQueries({ queryKey: queryKeys.seller.returnForOrder(id) });
            qc.invalidateQueries({ queryKey: queryKeys.seller.order(id) });
          }}
        />
      )}
      {/* AZIONI */}
      {passaggioLecito(order.delivery_status, 'ACCEPTED', 'negoziante') && (
        <div className="bg-white border border-cream-300 rounded-xl p-5">
          <p className="text-sm text-ink-600 mb-3">Vuoi accettare questo ordine?</p>
          <div className="flex gap-2 flex-wrap">
            <Button
              icon={CheckCircle2}
              onClick={() => transition.mutate({ newStatus: 'ACCEPTED' })}
              loading={transition.isPending}
            >
              Accetta ordine
            </Button>
            <Button
              variant="danger"
              icon={X}
              onClick={() => setRejectOpen(true)}
              disabled={reject.isPending}
            >
              Rifiuta
            </Button>
          </div>
        </div>
      )}
      {passaggioLecito(order.delivery_status, 'READY', 'negoziante') && (
        <div className="bg-white border border-cream-300 rounded-xl p-5">
          <p className="text-sm text-ink-600 mb-3">Quando hai finito di preparare l&apos;ordine:</p>
          <div className="flex gap-2 flex-wrap">
            <Button
              icon={Package}
              onClick={() => transition.mutate({ newStatus: 'READY' })}
              loading={transition.isPending}
            >
              {etichettaPronto(!!order.pickup_in_store)}
            </Button>
            {/* La rotta del rifiuto accetta anche un ordine già accettato (NEW e ACCEPTED). */}
            {order.delivery_status === 'ACCEPTED' && (
              <Button
                variant="danger"
                icon={X}
                onClick={() => setRejectOpen(true)}
                disabled={reject.isPending}
              >
                Non posso completarlo, annulla
              </Button>
            )}
            {/* Print thermal label — Operations Manager: 1 click vs scrivere a mano */}
            <a
              href={`/api/seller/orders/${order.id}/label`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 bg-white border border-cream-300 hover:border-primary-300 text-ink-900 px-4 py-2 rounded-lg font-semibold text-sm"
            >
              <Printer size={16} aria-hidden /> Stampa etichetta
            </a>
          </div>
        </div>
      )}
      {codiceIllegibile && (
        <div role="alert" className="bg-white border border-secondary-200 rounded-xl p-4 text-sm text-ink-700 flex flex-wrap items-center justify-between gap-2">
          <span>Non riesco a leggere il codice di ritiro per il fattorino.</span>
          <Button variant="secondary" onClick={() => { void letturaCodice.refetch(); }}>Riprova</Button>
        </div>
      )}
      {/* CODICE RITIRO (visibile dopo ACCEPTED) */}
      {showPickupCode && (
        <div className="bg-gradient-to-br from-primary-500 to-secondary-600 text-white rounded-2xl p-6 shadow-warm-lg">
          <div className="flex items-start justify-between gap-4 flex-wrap">
            <div className="flex-1 min-w-0">
              <p className="text-xs uppercase tracking-label text-primary-100 font-semibold">Codice ritiro</p>
              <p className="font-mono font-extrabold text-4xl sm:text-5xl tracking-[0.3em] my-2">
                {pickupCode!.code}
              </p>
              <p className="text-sm text-primary-100">
                {pickupCode!.verified_at
                  ? 'Codice già usato dal fattorino per ritirare.'
                  : 'Mostra questo codice (o il QR) al fattorino quando viene a ritirare l\'ordine.'}
              </p>
            </div>
            <div className="bg-white p-2 rounded-lg shrink-0">
              <SimpleQR value={pickupCode!.code} size={120} />
            </div>
          </div>
        </div>
      )}
      {/* RITIRO IN NEGOZIO: lo chiude il venditore, non il fattorino (#154) */}
      {order.pickup_in_store && ['ACCEPTED', 'READY'].includes(order.delivery_status) && (
        <div className="bg-white border border-primary-200 rounded-xl p-5">
          <p className="text-sm font-bold text-ink-900">Il cliente viene a ritirare in negozio</p>
          <p className="mt-1 text-sm text-ink-600">
            Quando passa a prendere l&apos;ordine, fatti leggere il suo codice di ritiro e scrivilo
            qui: l&apos;ordine risulta consegnato e{' '}
            {cod
              ? 'i contanti restano in cassa da te.'
              : 'il bonifico parte al prossimo giro.'}
          </p>
          <form
            className="mt-3 flex flex-wrap items-center gap-2"
            onSubmit={(e) => { e.preventDefault(); confermaRitiro.mutate(codiceRitiro); }}
          >
            <label htmlFor="codice-ritiro" className="sr-only">Codice di ritiro del cliente</label>
            <input
              id="codice-ritiro"
              value={codiceRitiro}
              onChange={(e) => setCodiceRitiro(e.target.value.replace(/\D/g, '').slice(0, 6))}
              inputMode="numeric"
              autoComplete="off"
              placeholder="000000"
              className="w-36 rounded-lg border border-cream-300 px-3 py-2 font-mono text-lg tracking-[0.3em] text-ink-900"
            />
            <Button
              type="submit"
              icon={CheckCircle2}
              loading={confermaRitiro.isPending}
              disabled={codiceRitiro.length !== 6}
            >
              Consegnato al cliente
            </Button>
          </form>
        </div>
      )}
      {order.delivery_status === 'READY' && !order.rider_id && !order.pickup_in_store && (
        <div className="bg-accent-50 border border-accent-200 rounded-xl p-4 text-sm text-accent-800 flex items-center gap-2">
          <Clock size={16} aria-hidden className="shrink-0" /> In attesa che un fattorino prenda in carico questo ordine.
        </div>
      )}
      {/* 28/11/2026 (onda 2, R06-014) — «Sta gestendo la consegna» solo mentre la consegna è sua: su un
          ordine annullato (il fattorino resta scritto sulla riga) diceva una consegna che non c'era più. */}
      {order.rider_id && STATI_DEL_FATTORINO.includes(order.delivery_status) && (
        <div className="bg-primary-50 border border-primary-200 rounded-xl p-4 text-sm text-primary-800 flex items-center gap-2">
          <Bike size={16} aria-hidden className="shrink-0" /> <span>Fattorino <strong>{order.rider?.full_name ?? 'assegnato'}</strong> sta gestendo la consegna.</span>
        </div>
      )}
      {ordineAnnullato && merceDaRimettere === true && (
        <div className="bg-accent-50 border border-accent-200 rounded-xl p-4 text-sm text-accent-800 flex flex-wrap items-center gap-3">
          <Package size={16} aria-hidden className="shrink-0" />
          <span className="min-w-0 flex-1">
            La merce di quest’ordine non è ancora tornata in vendita. Quando il fattorino te la riporta, rimettila in vendita da qui.
          </span>
          <Button type="button" size="sm" variant="secondary" loading={rimettiInVendita.isPending} onClick={() => rimettiInVendita.mutate()}>
            È tornata: rimettila in vendita
          </Button>
        </div>
      )}
      {/* CONTANTI: avviso incasso al rider. R06-014 — Al futuro finché la consegna non è chiusa; a
          consegna fatta al passato; mai sul ritiro in negozio, dove i contanti li prende il negozio. */}
      {cod && !order.pickup_in_store && order.delivery_status !== 'CANCELED' && (
        <div className="bg-olive-50 border border-olive-200 rounded-xl p-4 text-sm text-olive-800 flex items-center gap-2">
          <Banknote size={16} aria-hidden className="shrink-0 text-olive-700" />
          {order.delivery_status === 'DELIVERED' ? (
            <span>Il fattorino ha incassato <strong>{formatPrice(order.total_price)}</strong> in contanti alla consegna.</span>
          ) : (
            <span>Il fattorino incassa <strong>{formatPrice(order.total_price)}</strong> in contanti alla consegna.</span>
          )}
        </div>
      )}
      {/* CLIENTE + INDIRIZZO */}
      <div className="bg-white border border-cream-300 rounded-xl p-6">
        <h2 className="font-serif font-bold text-ink-900 mb-3">Cliente</h2>
        <div className="text-sm space-y-1 text-ink-700">
          <p className="font-medium text-ink-900">{order.delivery_full_name}</p>
          <p className="flex items-center gap-1.5"><Phone size={14} aria-hidden className="shrink-0 text-ink-400" /> <a href={`tel:${order.delivery_phone}`} className="text-primary-700 hover:underline">{order.delivery_phone}</a></p>
          <p className="flex items-start gap-1.5"><MapPin size={14} aria-hidden className="shrink-0 text-ink-400 mt-0.5" /> <span className="min-w-0 [overflow-wrap:anywhere]">{order.delivery_address}, {order.delivery_zip} {order.delivery_city}</span></p>
          {order.delivery_notes && <p className="text-ink-500 italic mt-2 break-words [overflow-wrap:anywhere]">Note: {order.delivery_notes}</p>}
        </div>
      </div>
      {/* PRODOTTI */}
      <div className="bg-white border border-cream-300 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-cream-200">
          <h2 className="font-serif font-bold text-ink-900">Da preparare</h2>
        </div>
        <div className="divide-y divide-cream-100">
          {order.order_items.map((it) => {
            const img = fotoDellaRigaOrdine(it);
            // 4/12/2026 — La variante scelta dal cliente («1 kg», «Taglia L»): senza, due taglie dello
            // stesso capo erano due righe identiche e il negozio preparava quella sbagliata.
            const variante = it.variant_label?.trim();
            return (
              <div key={it.id} className="px-6 py-3 flex items-center gap-4">
                <div className="w-14 h-14 rounded bg-cream-100 overflow-hidden flex items-center justify-center shrink-0">
                  {img ? (
                    (<img src={img} alt="" loading="lazy" className="w-full h-full object-cover" />)
                  ) : <Package size={20} className="text-ink-400" aria-hidden />}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-medium text-ink-900 line-clamp-2 break-words">{nomeDellaRigaOrdine(it)}</p>
                  {variante && <p className="text-sm font-semibold text-ink-700 break-words">{variante}</p>}
                  <p className="text-xs text-ink-500">{formatPrice(Number(it.unit_price))} × {it.quantity}</p>
                </div>
                <div className="text-right shrink-0">
                  <p className="font-bold font-serif text-lg text-ink-900">×{it.quantity}</p>
                  <p className="text-xs text-ink-500">{formatPrice(Number(it.unit_price) * it.quantity)}</p>
                </div>
              </div>
            );
          })}
        </div>
        {/* Il riepilogo del negoziante aveva lo stesso difetto di quello del cliente: Subtotale,
            Spedizione, Totale — e il totale non era la somma. Mancavano la consegna MyCity, lo
            sconto del codice e il credito usato. Stessa regola, stessa funzione. */}
        <div className="px-6 py-4 border-t border-cream-200 bg-cream-50 text-sm space-y-1">
          {riepilogo.voci.map((v) => (
            <div key={v.etichetta} className="flex justify-between">
              <span className="text-ink-600">{v.etichetta}</span>
              <span>
                {cifraDellaVoce(v, (c) => formatPrice(c / 100))}
              </span>
            </div>
          ))}
          <div className="flex justify-between"><span className="text-ink-600">Pagamento</span><span className="font-medium text-ink-800">{cod ? 'Contanti alla consegna' : 'Carta (online)'}</span></div>
          <div className="flex justify-between font-bold text-base pt-1 border-t border-cream-300"><span>Totale</span><span className="font-serif text-primary-800">{formatPrice(order.total_price)}</span></div>
          {!riepilogo.torna && (
            <p className="border-t border-cream-200 pt-1 text-xs text-ink-500">
              Le voci qui sopra non fanno esattamente il totale
              ({formatPrice(Math.abs(riepilogo.differenzaCentesimi) / 100)} di differenza).
              Il totale è quello scritto sull&apos;ordine.
            </p>
          )}
        </div>
      </div>

      <RejectDialog
        open={rejectOpen}
        pending={reject.isPending}
        onCancel={() => setRejectOpen(false)}
        onConfirm={(reason) => reject.mutate(reason || undefined)}
      />
    </div>
  );
}
