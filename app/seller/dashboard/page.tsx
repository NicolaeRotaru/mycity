'use client';

import { useEffect, useState } from 'react';
import { ordineContaNelFatturato, metricheVenditore, totaliDiSempre, pezziVenduti, sottotitoloOrdini, type NumeriDalDatabase } from '@/lib/metriche-venditore';
import {
  avvisoLettureFallite, lettureFallite, letturaRiuscita, targhettaArticoli, targhettaNetto,
  targhettaProdotti, targhettaValutazione, type Targhetta,
} from '@/lib/letture-cruscotto';
import { giornoPiacenza, inizioGiornoPiacenza } from '@/lib/tempo-piacenza';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  Plus, ExternalLink, Share2, ArrowRight, TrendingUp, Package, Star, Receipt,
  Tag, Camera, BarChart3, Users, Wallet, LayoutTemplate, Store, Upload, LifeBuoy,
  Megaphone, Landmark, AlertTriangle, EyeOff, type LucideIcon,
} from 'lucide-react';
import { supabase } from '@/lib/supabase/client';
import { formatPrice } from '@/lib/format';
import { trackSellerOnboardingCompleted } from '@/lib/analytics/events';
import { useProfile } from '@/components/hooks/useProfile';
import StoreAvatar from '@/components/StoreAvatar';
import SellerHealthScore from '@/components/seller/SellerHealthScore';
import SellerOnboardingChecklist from '@/components/seller/SellerOnboardingChecklist';
import RiquadroAbbonamento from '@/components/seller/RiquadroAbbonamento';
import RiquadroDodiciVoci from '@/components/seller/RiquadroDodiciVoci';
import { haGiaVenduto } from '@/lib/digitalizzazione/dodici-voci';
import { LoadingState } from '@/components/ui/LoadingState';
import { ErrorState } from '@/components/ui/ErrorState';
import { vistaDaQuery } from '@/lib/vista-query';
import { Button } from '@/components/ui/Button';
import { queryKeys } from '@/lib/queries/keys';
import { CARICAMENTO_DA_FILE_ACCESO } from '@/lib/funzioni-al-lancio';
import { esitoRientroDaStripe, type EsitoRientro, type StatoConnect } from './esito-stripe';
import { useNegozioInVetrina } from '@/components/seller/RiquadroAbbonamento';
import { statoDelNegozio } from '@/lib/agenzia/riquadro-abbonamento';

/**
 * Quante righe d'ordine il browser accetta di leggere in una volta.
 *
 * 6/9/2026 — NON E' UNA SCELTA NOSTRA: e' il tetto che il server applica
 * comunque (`supabase/config.toml`, max_rows = 1000), e lo applicava IN
 * SILENZIO. La query qui sotto non aveva ne' limite ne' finestra: chiedeva ogni
 * riga che il negozio avesse mai venduto, ne riceveva mille scelte dal server e
 * il cruscotto le contava come se fossero tutte. Un panificio con 1.200 righe
 * da gennaio leggeva un numero fermo, piu' basso del vero, proprio mentre
 * vendeva di piu'. Adesso il tetto e' scritto qui: quando lo si tocca il
 * cruscotto lo dice («137+»), invece di dare per buono un numero mozzato.
 */
const TETTO_RIGHE = 1000;

export default function SellerDashboard() {
  const { profile, isSeller, isAdmin } = useProfile();
  const queryClient = useQueryClient();

  /**
   * Cosa è successo davvero su Stripe, al rientro dall'inserimento dell'IBAN.
   * `null` finché non si torna da lì: la pagina normale non mostra niente.
   */
  const [rientroStripe, setRientroStripe] = useState<EsitoRientro | null>(null);

  // Feedback + sync al rientro da Stripe Connect onboarding. Il webhook
  // account.updated potrebbe non arrivare (es. endpoint non iscritto agli
  // eventi Connect): qui rileggiamo lo stato da Stripe e invalidiamo le viste
  // che lo mostrano, così checklist e Guadagni si aggiornano subito.
  //
  // 3/9/2026 — E QUI USCIVA SEMPRE «CONFIGURAZIONE PAGAMENTI AGGIORNATA!».
  // La risposta della rotta non veniva mai aperta: il messaggio verde era
  // scritto in fondo all'effetto, fuori dal try, senza nessun controllo. Chi
  // finiva l'onboarding coi documenti ancora da caricare leggeva che era tutto
  // a posto e cominciava a vendere, con gli incassi fermi su Stripe. Adesso il
  // messaggio lo decide `esitoRientroDaStripe` a partire dallo stato vero, e
  // qui non resta niente da scegliere.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const s = params.get('stripe');
    if (s === 'connected') {
      (async () => {
        let stato: StatoConnect | null = null;
        try {
          const { data: { session } } = await supabase.auth.getSession();
          const token = session?.access_token;
          const risposta = await fetch('/api/stripe/connect/refresh-status', {
            method: 'POST',
            headers: token ? { authorization: `Bearer ${token}` } : {},
          });
          // Una risposta che non è andata bene non è uno stato: resta `null`,
          // cioè «non l'ho potuto verificare».
          stato = risposta.ok ? ((await risposta.json()) as StatoConnect) : null;
        } catch {
          /* il webhook resta come fallback: qui si dice solo la verità a schermo */
        }
        const esito = esitoRientroDaStripe(stato);
        // L'onboarding è «completato» quando Stripe paga, non quando il
        // negoziante torna sulla pagina: prima questo evento partiva sempre.
        if (esito.tono === 'ok') trackSellerOnboardingCompleted();
        queryClient.invalidateQueries({ queryKey: ['seller'] });
        setRientroStripe(esito);
        if (esito.tono === 'ok') toast.success(esito.titolo);
        else if (esito.tono === 'attesa') toast(esito.titolo, { icon: <Landmark size={18} aria-hidden /> });
        else toast.error(esito.titolo);
      })();
      window.history.replaceState({}, '', '/seller/dashboard');
    } else if (s === 'refresh') {
      toast('Configurazione interrotta. Riprova quando vuoi dalla pagina Guadagni.', { icon: <Landmark size={18} aria-hidden /> });
      window.history.replaceState({}, '', '/seller/dashboard');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const queryStats = useQuery({
    queryKey: queryKeys.seller.stats,
    queryFn: async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Non autenticato');

      // Una finestra sola per tutta la lettura: gli ordini e le righe d'ordine
      // guardano gli stessi trenta giorni. Prima ognuno se la calcolava per
      // conto suo, in due punti diversi del file.
      const inizio30 = new Date(Date.now() - 30 * 86400000);

      // 8/9/2026 — QUI I DUE CONTEGGI ERANO DESTRUTTURATI (`{ count: productCount }`),
      // e la destrutturazione buttava via il campo `error` della risposta: da quel
      // punto in poi un conteggio fallito era indistinguibile da un conteggio a
      // zero. Adesso arriva la risposta intera e a decidere e' `letturaRiuscita`.
      const [prodottiRes, disponibiliRes, righeRes, recensioniRes, ordiniRes, numeriRes] = await Promise.all([
        supabase.from('products').select('id', { count: 'exact', head: true }).eq('seller_id', user.id),
        supabase.from('products').select('id', { count: 'exact', head: true })
          .eq('seller_id', user.id).eq('status', 'available'),
        // 6/9/2026 — QUI SI SCARICAVANO OGNI RIGA D'ORDINE MAI VENDUTA, senza
        // finestra e senza limite, per contare gli articoli venduti. Il fix del
        // 22/8 aveva messo il confine solo alla query gemella (`orders`, qui
        // sotto): questa e' rimasta com'era. `orders!inner` serve a far valere
        // la data sulle righe, non sull'ordine annidato.
        supabase.from('order_items')
          .select('id, quantity, orders!inner(created_at, delivery_status, payment_status), products!inner(seller_id)')
          .eq('products.seller_id', user.id)
          .gte('orders.created_at', inizio30.toISOString())
          .limit(TETTO_RIGHE),
        // Il voto medio lo fa il database da anni (migrazione 052, la stessa
        // funzione che usano le vetrine): torna una riga invece di tutte le
        // recensioni del negozio, che si fermavano a mille senza dirlo.
        supabase.rpc('store_review_stats', { p_store_ids: [user.id] }),
        // #218 — Gli stessi ordini che leggono le altre due pagine del
        // venditore, con le stesse colonne: cosi' i tre «fatturato» diventano
        // uno solo. Qui sotto si mostrano due grandezze dette per nome —
        // «incassato» (lordo) e «il tuo netto» — non una sola ambigua.
        // 22/8/2026 — QUI SI SCARICAVA OGNI ORDINE CHE IL NEGOZIO ABBIA MAI
        // RICEVUTO, per fare quattro somme nel browser. Con mille ordini sono
        // megabyte che viaggiano fino a un telefono per produrre quattro numeri.
        // Adesso il browser legge solo gli ultimi trenta giorni — quelli che
        // servono ai riquadri «oggi / 7 giorni / 30 giorni» — e i totali di
        // sempre li somma il database, che ci mette millisecondi.
        // 3/9/2026 — `refunded_amount_cents` non veniva letto: la definizione
        // unica del fatturato poteva anche imparare a togliere i rimborsi, ma
        // qui non le arrivavano. Un ordine da 100 € rimborsato per 40 restava
        // 100 sul cruscotto del negoziante.
        // 11/12/2026 — Il server consegna al massimo mille righe per richiesta, e lo fa in silenzio: oltre
        // mille ordini in trenta giorni i tre riquadri si fermavano al millesimo. Adesso si leggono a pagine
        // da mille, in un ordine fisso (data e id), fino a una pagina corta. Un ordine che arriva fra una
        // pagina e l'altra spinge in giu' di un posto quelli vecchi, e l'ultimo della pagina letta torna in
        // cima alla pagina dopo: si tengono per id, cosi' nessun ordine si conta due volte.
        (async () => {
          const tutti = new Map<unknown, Record<string, unknown>>();
          for (let da = 0; ; da += TETTO_RIGHE) {
            const pagina = await supabase.from('orders')
              .select('id, total_price, delivery_status, payment_status, payment_method, application_fee_cents, shipping_cost, delivery_fee_cents, refunded_amount_cents, wallet_applied_cents, seller_payout_cents, seller_payout_reversed_cents, created_at')
              .eq('seller_id', user.id)
              .gte('created_at', inizio30.toISOString())
              .order('created_at', { ascending: false })
              .order('id', { ascending: false })
              .range(da, da + TETTO_RIGHE - 1);
            if (pagina.error) return { data: null, error: pagina.error };
            const righePagina = (pagina.data ?? []) as unknown as Record<string, unknown>[];
            for (const riga of righePagina) tutti.set(riga.id, riga);
            if (righePagina.length < TETTO_RIGHE) return { data: [...tutti.values()], error: null };
          }
        })(),
        supabase.rpc('numeri_del_negozio', { p_seller: user.id, p_giorni: 30 }),
      ]);
      // Gli ordini sono l'unica lettura vitale: senza, la pagina non ha niente da
      // dire e va a schermata d'errore, con il suo «riprova». Le altre cinque
      // valgono una targhetta ciascuna: se salta una, il resto della pagina e'
      // ancora vero, e sarebbe stupido nasconderlo. Ma la targhetta che manca
      // deve DIRLO — prima mostrava zero, cioe' una risposta.
      if (ordiniRes.error) throw ordiniRes.error;
      const guasti = lettureFallite({
        prodotti: prodottiRes,
        disponibili: disponibiliRes,
        righe: righeRes,
        recensioni: recensioniRes,
      });
      const ordini = ordiniRes.data ?? [];
      const daInizioOggi = inizioGiornoPiacenza(giornoPiacenza());
      const metriche = (da?: Date) => metricheVenditore(ordini as never[], da);

      // I totali di sempre arrivano dal database. Se la funzione non c'e'
      // ancora (migrazione 126 non applicata), o se c'e' ma non sa dei
      // rimborsi, si ricade sugli ultimi trenta giorni: un numero piu' basso
      // del vero, ma mai piu' alto — e un totale gonfiato dai rimborsi mai
      // sottratti e' esattamente il numero su cui il negoziante si arrabbia.
      // Il cancello sta in `totaliDiSempre`, che ha la sua prova.
      const numeri = (numeriRes?.data ?? null) as NumeriDalDatabase;
      const totali = totaliDiSempre(numeri, metriche());
      const oggi = metriche(daInizioOggi);
      const sette = metriche(new Date(Date.now() - 7 * 86400000));
      const trenta = metriche(inizio30);

      type OrderItem = {
        quantity?: number | null;
        orders?: { delivery_status?: string | null; payment_status?: string | null } | null;
      };
      // Solo gli articoli di ordini pagati e non annullati.
      //
      // Prima si sommava tutto, senza guardare lo stato: dentro c'erano ordini
      // annullati e ordini mai pagati, quindi questo riquadro mostrava il numero
      // piu' alto delle tre pagine del venditore — e nessuno dei tre coincideva
      // con gli altri. La definizione unica sta in lib/metriche-venditore.
      const righe = righeRes.data ?? [];
      const itemsArr = (righe as unknown as OrderItem[]).filter((it) =>
        ordineContaNelFatturato({
          total_price: 0,
          delivery_status: it.orders?.delivery_status ?? null,
          payment_status: it.orders?.payment_status ?? null,
        }),
      );
      // Le righe arrivate sono quante il tetto ne concede: allora il conto qui
      // sotto e' un «almeno», e a schermo si scrive come tale.
      const articoliTroncati = righe.length >= TETTO_RIGHE;

      // Qui si contavano anche gli articoli di oggi, di sette e di trenta
      // giorni, e il loro venduto: quattro somme che nessun riquadro mostrava
      // — i tre riquadri in cima leggono gli ordini, non le righe. Erano il
      // motivo per cui serviva la storia intera del negozio.
      type Recensioni = { avg: number | string | null; count: number | null };
      const recensioni = ((recensioniRes.data ?? []) as Recensioni[])[0] ?? null;
      // `numeric` e `bigint` arrivano da Postgres come testo: senza conversione
      // «4.50» non e' un numero e la targhetta mostra un trattino.
      const avgRating = Number(recensioni?.avg ?? 0) || 0;
      const reviewCount = Number(recensioni?.count ?? 0) || 0;

      // Le quattro targhette escono di qui gia' decise — numero e riga piccola —
      // perche' la decisione «questo l'ho letto?» dentro il disegno non la
      // potrebbe eseguire nessuna prova. Il componente non ha piu' un ramo suo.
      const disponibili = letturaRiuscita(disponibiliRes) ? (disponibiliRes.count ?? 0) : null;
      return {
        // I valori grezzi che servono alla navigazione. `null` vuol dire «non
        // l'ho letto»: chi lo usa deve guardarlo, e non puo' scambiarlo per zero.
        availableCount: disponibili,
        reviewCount: letturaRiuscita(recensioniRes) ? reviewCount : null,
        // 4/12/2026 — Le dodici voci europee: «ha già venduto?». Dal conteggio di sempre del
        // database; senza, dai trenta giorni, dove uno zero vuol dire «non so» (lib/digitalizzazione).
        haVenduto: haGiaVenduto((numeri as { ordini_contati?: unknown } | null | undefined)?.ordini_contati, trenta.ordini),
        // Le targhette in cima, gia' scritte.
        netto: targhettaNetto({
          netto: formatPrice(totali.tuoNettoCents / 100),
          incassato: formatPrice(totali.incassatoCents / 100),
          finestra: totali.finestra,
        }),
        prodotti: targhettaProdotti({
          letta: letturaRiuscita(prodottiRes) && letturaRiuscita(disponibiliRes),
          disponibili: disponibili ?? 0,
          totali: prodottiRes.count ?? 0,
        }),
        valutazione: targhettaValutazione({
          letta: letturaRiuscita(recensioniRes),
          media: avgRating,
          quante: reviewCount,
        }),
        // Articoli venduti negli ultimi trenta giorni, e se il tetto e' stato
        // toccato. #218 — il denaro mostrato resta quello della definizione unica.
        articoli: targhettaArticoli({
          letta: letturaRiuscita(righeRes),
          // 5/11/2026 — i pezzi, non le righe: sei cornetti in un ordine sono sei.
          quanti: pezziVenduti(itemsArr),
          troncato: articoliTroncati,
        }),
        avviso: avvisoLettureFallite(guasti),
        revenueToday: oggi.tuoNettoCents / 100,
        revenue7: sette.tuoNettoCents / 100,
        revenue30: trenta.tuoNettoCents / 100,
        // R13-007 — Gli ordini RICEVUTI, contanti da incassare compresi: alle 9 il fornaio con tre
        // ordini in contanti da preparare leggeva «0 ordini». I soldi restano quelli entrati.
        ordiniOggi: oggi.ricevuti,
        ordini7: sette.ricevuti,
        ordini30: trenta.ricevuti,
        daIncassareOggi: oggi.daIncassareCents,
        daIncassare7: sette.daIncassareCents,
        daIncassare30: trenta.daIncassareCents,
      };
    },
    enabled: isSeller,
  });

  // Qui c'era `if (isLoading || !stats) return <LoadingState />`. Con la lettura fallita `isLoading`
  // torna falso ma `stats` resta undefined, quindi `!stats` è vero: la prima schermata che il
  // negoziante apre restava sullo scheletro PER SEMPRE, senza un modo di sapere che era fallito né
  // di riprovare. Stessa radice del difetto dei Guadagni, sintomo opposto: là il sito diceva una
  // cosa falsa, qui non diceva niente.
  const vista = vistaDaQuery(queryStats);
  // 4/12/2026 — La pillola sotto il nome diceva sempre «Negozio attivo», anche col negozio approvato e nascosto ai
  // clienti, mentre il riquadro qui sopra diceva «La tua vetrina non è ancora visibile». Ora legge la stessa regola.
  const approvato = profile?.is_approved === true;
  const statoNegozio = statoDelNegozio(approvato, useNegozioInVetrina(profile?.id ?? '', approvato));
  // 5/11/2026 — L'amministratore entra nell'area negozio, ma la lettura del
  // cruscotto e' accesa solo per i negozi: spenta resta «in caricamento» per
  // sempre. Gli si dice dove guardare invece dello scheletro senza fine.
  if (isAdmin) {
    return (
      <ErrorState
        title="Questo è il cruscotto di un negozio"
        description="Sei entrato come amministratore: i numeri dei negozi li trovi nel pannello amministrazione."
      />
    );
  }
  if (vista.mostraScheletro) return <LoadingState />;
  if (vista.mostraErrore) {
    return (
      <ErrorState
        title="Non sono riuscito a leggere i dati del tuo negozio"
        description="La lettura non è riuscita. Non vuol dire che il negozio sia vuoto: riprova fra un momento."
        onRetry={() => queryStats.refetch()}
      />
    );
  }
  const stats = vista.dati!;

  const storeName = profile?.store_name || 'il tuo negozio';
  const storeUrl = profile?.id ? `/store/${profile.id}` : null;

  const share = async () => {
    if (!profile?.id) return;
    const url = `${window.location.origin}/store/${profile.id}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: storeName, url });
      } else {
        await navigator.clipboard.writeText(url);
        toast.success('Link della vetrina copiato!');
      }
    } catch { /* annullato dall'utente */ }
  };

  return (
    <div className="space-y-7">
      {/* ===== Abbonamento: da scegliere, o pagamento da sistemare — primo blocco (24/11/2026) =====
          Nicola: «la sezione abbonamento deve essere nella home page, nel dashboard del venditore».
          Prende il posto dell'avviso della modalità demo e del riquadro del preventivo. */}
      <RiquadroAbbonamento posizione="cima" />

      {/* ===== HERO ===== */}
      <section className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-primary-700 via-primary-600 to-secondary-700 text-white shadow-warm-lg">
        <div className="absolute -top-16 -right-10 w-64 h-64 rounded-full bg-white/10 blur-2xl" aria-hidden />
        <div className="absolute -bottom-20 -left-10 w-56 h-56 rounded-full bg-accent-400/20 blur-2xl" aria-hidden />

        <div className="relative p-6 sm:p-8">
          <div className="flex flex-wrap items-center gap-4">
            <StoreAvatar logoUrl={profile?.store_logo} storeName={profile?.store_name} size="lg" className="ring-4 ring-white/25 shadow-warm" />
            <div className="min-w-0 flex-1">
              {/* 3/9/2026 — era `text-white/75`: 3,48 volte di stacco sul punto
                  piu' chiaro della sfumatura, contro le 4,5 che servono. */}
              <p className="text-white text-sm">Bentornato</p>
              <h1 className="font-serif text-3xl sm:text-4xl font-bold leading-tight truncate">{storeName}</h1>
              {/* Il verde trasparente lasciava il bianco a 3,89 volte di stacco:
                  olive-600 pieno lo porta a 4,78. */}
              {statoNegozio.tipo === 'visibile' ? (
                <span data-testid="stato-del-negozio" className="inline-flex items-center gap-1.5 mt-1.5 text-xs font-semibold bg-olive-600 text-white rounded-full px-2.5 py-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" /> {statoNegozio.etichetta}
                </span>
              ) : (
                <span data-testid="stato-del-negozio" className="inline-flex items-center gap-1.5 mt-1.5 text-xs font-semibold bg-cream-50 text-ink-900 rounded-full px-2.5 py-1">
                  {statoNegozio.tipo === 'nascosto' && <EyeOff size={12} aria-hidden />} {statoNegozio.etichetta}
                </span>
              )}
            </div>

            <div className="flex flex-wrap gap-2 w-full sm:w-auto">
              <Button
                href="/seller/products/new"
                variant="secondary"
                icon={Plus}
                className="flex-1 sm:flex-none"
              >
                Pubblica prodotto
              </Button>
              {storeUrl && (
                <Link
                  href={storeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 bg-white/15 hover:bg-white/25 border border-white/25 text-white font-semibold px-4 py-2.5 rounded-xl transition-colors"
                >
                  <ExternalLink size={18} /> Vetrina
                </Link>
              )}
              {profile?.id && (
                <button
                  type="button"
                  onClick={share}
                  aria-label="Condividi la vetrina"
                  className="inline-flex items-center justify-center gap-2 bg-white/15 hover:bg-white/25 border border-white/25 text-white font-semibold px-3 py-2.5 rounded-xl transition-colors"
                >
                  <Share2 size={18} />
                </button>
              )}
            </div>
          </div>

          {/* Il tuo netto per periodo — stessa definizione delle altre pagine.

              6/9/2026 — ERANO TRE IN FILA ANCHE SUL TELEFONO. Su uno schermo da
              360 punti a ogni riquadro restavano una sessantina di punti di
              spazio scritto, e «€234.56» ne occupa una settantina: la cifra
              usciva dal suo riquadro e finiva sopra quello accanto. Adesso sul
              telefono «Oggi» — il numero che il negoziante guarda la mattina —
              prende tutta la riga, e gli altri due stanno appaiati sotto; da
              tablet in su tornano tutti e tre in fila. */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-3 mt-6">
            <HeroStat label="Oggi" value={formatPrice(stats.revenueToday)} sub={sottotitoloOrdini(stats.ordiniOggi, stats.daIncassareOggi)} className="col-span-2 sm:col-span-1" />
            <HeroStat label="7 giorni" value={formatPrice(stats.revenue7)} sub={sottotitoloOrdini(stats.ordini7, stats.daIncassare7)} />
            <HeroStat label="30 giorni" value={formatPrice(stats.revenue30)} sub={sottotitoloOrdini(stats.ordini30, stats.daIncassare30)} />
          </div>
        </div>
      </section>

      {/* ===== Abbonamento attivo: più piccolo, dopo i numeri del giorno (24/11/2026) ===== */}
      <RiquadroAbbonamento posizione="dopo-numeri" />

      {/* ===== Le dodici voci europee: quante ne ha il negozio, e cosa gli porta un abbonamento (4/12/2026) ===== */}
      <RiquadroDodiciVoci haVenduto={stats.haVenduto} />

      {/* ===== Rientro da Stripe: quello che Stripe ha risposto davvero =====
          Il messaggio a comparsa sparisce dopo qualche secondo. Se i pagamenti
          non sono attivi il negoziante deve poterlo rileggere, e sapere dove si
          finisce: qui resta scritto finché non ricarica la pagina. */}
      {rientroStripe && rientroStripe.tono !== 'ok' && (
        <section
          role="status"
          className={`rounded-2xl border p-4 sm:p-5 ${
            rientroStripe.tono === 'attesa'
              ? 'bg-accent-50 border-accent-300'
              : 'bg-secondary-50 border-secondary-300'
          }`}
        >
          <div className="flex items-start gap-3">
            <Landmark size={20} className="text-ink-700 shrink-0 mt-0.5" aria-hidden />
            <div className="min-w-0">
              <p className="font-semibold text-ink-900">{rientroStripe.titolo}</p>
              {rientroStripe.dettaglio && (
                <p className="text-sm text-ink-700 mt-1">{rientroStripe.dettaglio}</p>
              )}
              <Link
                href="/seller/earnings"
                className="inline-flex items-center gap-1.5 mt-3 font-semibold text-primary-700 underline underline-offset-2"
              >
                Vai a Guadagni <ArrowRight size={16} aria-hidden />
              </Link>
            </div>
          </div>
        </section>
      )}

      {/* ===== Onboarding (si nasconde da solo al 100%) ===== */}
      <SellerOnboardingChecklist />

      {/* ===== Quello che non sono riuscito a leggere =====
          Il trattino su una targhetta dice «questo numero no», ma solo a chi la
          sta guardando. Qui la pagina dice di che cosa non fidarsi, e — cosa che
          prima non esisteva da nessuna parte — che si puo' riprovare. */}
      {stats.avviso && (
        <section role="status" className="rounded-2xl border border-accent-300 bg-accent-50 p-4 sm:p-5">
          <div className="flex items-start gap-3">
            <AlertTriangle size={20} className="text-ink-700 shrink-0 mt-0.5" aria-hidden />
            <div className="min-w-0">
              <p className="font-semibold text-ink-900">{stats.avviso.titolo}</p>
              <p className="text-sm text-ink-700 mt-1">{stats.avviso.dettaglio}</p>
              {/* Si spegne mentre rilegge: due tocchi non fanno due letture. */}
              <button
                type="button"
                onClick={() => queryStats.refetch()}
                disabled={queryStats.isFetching}
                className="mt-3 inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-ink-400 px-4 py-2.5 font-semibold text-ink-900 transition-colors hover:bg-cream-100 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {queryStats.isFetching ? 'Rileggo…' : 'Riprova'}
              </button>
            </div>
          </div>
        </section>
      )}

      {/* ===== KPI complessivi ===== */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {/* Ogni targhetta arriva gia' decisa da lib/letture-cruscotto: qui non
            si sceglie piu' niente, e quindi non si puo' piu' sbagliare a
            scegliere. «Il tuo netto» adesso dice anche che periodo copre. */}
        <KpiCard icon={TrendingUp} tint={TINT.olive} label="Il tuo netto" targhetta={stats.netto} />
        <KpiCard icon={Package} tint={TINT.primary} label="Prodotti in vendita" targhetta={stats.prodotti} />
        <KpiCard icon={Star} tint={TINT.accent} label="Valutazione media" targhetta={stats.valutazione} />
        <KpiCard icon={Receipt} tint={TINT.secondary} label="Articoli venduti" targhetta={stats.articoli} />
      </div>

      {/* ===== HUB: ogni funzione, ogni pagina ===== */}
      <NavGroup title="Vendite" hint="Catalogo, ordini, marketing" tint={TINT.primary}>
        <NavTile href="/seller/products"   icon={Package}       title="Prodotti"   desc="Catalogo e disponibilità" meta={stats.availableCount !== null ? `${stats.availableCount} in vendita` : undefined} tint={TINT.primary} />
        <NavTile href="/seller/orders"     icon={Receipt}       title="Ordini"     desc="Prepara e gestisci" tint={TINT.primary} />
        <NavTile href="/seller/promotions" icon={Tag}           title="Promozioni" desc="Sconti e offerte" tint={TINT.primary} />
        <NavTile href="/seller/stories"    icon={Camera}        title="Storie"     desc="Contenuti 24h" tint={TINT.primary} />
      </NavGroup>

      <NavGroup title="Crescita" hint="Capisci i numeri e fai di più" tint={TINT.olive}>
        <NavTile href="/seller/analytics" icon={BarChart3} title="Analisi"    desc="Andamento e insight" tint={TINT.olive} />
        <NavTile href="/seller/customers" icon={Users}     title="Clienti"    desc="Chi compra da te" tint={TINT.olive} />
        <NavTile href="/seller/reviews"   icon={Star}      title="Recensioni" desc="Reputazione e feedback" meta={stats.reviewCount ? `${stats.reviewCount} totali` : undefined} tint={TINT.olive} />
        <NavTile href="/seller/earnings"  icon={Wallet}    title="Guadagni"   desc="Incassi e pagamenti" tint={TINT.olive} />
      </NavGroup>

      <NavGroup title="Il tuo negozio" hint="Vetrina, profilo, strumenti" tint={TINT.accent}>
        <NavTile href="/seller/site"            icon={LayoutTemplate} title="Costruisci il sito" desc="Vetrina e pagine" tint={TINT.accent} />
        <NavTile href="/seller/profile"         icon={Store}          title="Profilo negozio"    desc="Contatti e orari" tint={TINT.accent} />
        {CARICAMENTO_DA_FILE_ACCESO && <NavTile href="/seller/products/import" icon={Upload}         title="Importa prodotti"   desc="Carica in massa (CSV)" tint={TINT.accent} />}
        <NavTile href="/seller/help"            icon={LifeBuoy}       title="Centro venditori"   desc="Guide e assistenza" tint={TINT.accent} />
      </NavGroup>

      {/* ===== Health score + crescita ===== */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start min-w-0">
        <SellerHealthScore />
        <div className="bg-white border border-cream-300 rounded-2xl p-6 shadow-warm">
          <h2 className="font-serif text-xl font-bold text-ink-900 flex items-center gap-2">
            <Megaphone size={20} className="text-accent-600" /> Fai crescere le vendite
          </h2>
          <p className="text-sm text-ink-500 mt-1 mb-4">Tre mosse semplici per portare più clienti.</p>
          <ul className="space-y-2.5">
            {/* Il consiglio «aggiungi prodotti» vale solo se so quanti ne ha:
                con la lettura fallita `availableCount` e' null, e un consiglio
                dato su un numero mai letto e' un consiglio inventato. */}
            {stats.availableCount !== null && stats.availableCount < 8 && (
              <TipRow href="/seller/products/new" icon={Plus} title="Aggiungi prodotti" desc="Più scelta in vetrina dà ai clienti più motivi per comprare da te." />
            )}
            <TipRow href="/seller/promotions" icon={Tag} title="Lancia una promo" desc="Uno sconto a tempo crea urgenza e fa salire le vendite." />
            <TipRow href="/seller/stories" icon={Camera} title="Pubblica una storia" desc="Le storie (24h) portano i clienti dentro al tuo negozio." />
            {storeUrl && (
              <TipRow href={storeUrl} external icon={Share2} title="Condividi la vetrina" desc="Manda il link a clienti e amici per farti conoscere." />
            )}
          </ul>
        </div>
      </div>
    </div>
  );
}

/* ============================ helpers ============================ */

type Tint = { bg: string; fg: string; ring: string };
const TINT: Record<'primary' | 'olive' | 'accent' | 'secondary', Tint> = {
  primary:   { bg: 'bg-primary-100',   fg: 'text-primary-700',   ring: 'group-hover:border-primary-300' },
  olive:     { bg: 'bg-olive-100',     fg: 'text-olive-700',     ring: 'group-hover:border-olive-300' },
  accent:    { bg: 'bg-accent-100',    fg: 'text-accent-700',    ring: 'group-hover:border-accent-300' },
  secondary: { bg: 'bg-secondary-100', fg: 'text-secondary-700', ring: 'group-hover:border-secondary-300' },
};

/**
 * 3/9/2026 — LE RIGHE CHE SPIEGANO I NUMERI NON SI LEGGEVANO.
 *
 * È lo schermo che il negoziante apre ogni mattina, e la riga illeggibile era
 * proprio quella che dice cosa vuol dire la cifra sopra. Misurato sui colori
 * veri, sul punto più chiaro della sfumatura (primary-600) con sopra la
 * targhetta `bg-white/10`: `text-white/70` staccava 2,87 volte e
 * `text-white/60` 2,49, contro le 4,5 richieste. E a 11 pixel, il carattere più
 * piccolo del sito.
 *
 * Schiarire il testo non bastava: su quel fondo NEMMENO IL BIANCO PIENO ci
 * arriva (4,22). Il difetto non era il testo trasparente, era la targhetta che
 * schiariva il fondo. Adesso la targhetta scurisce invece di schiarire
 * (`bg-black/10`) e il testo è un colore pieno del sistema: cream-200 stacca
 * 5,02 volte, il numero in bianco 5,85. Gli 11 pixel diventano 12, il gradino
 * minimo dichiarato.
 *
 * A tenerlo vero è tests/unit/i-numeri-del-negozio-si-leggono, che il conto lo
 * rifà sui colori veri invece di cercare una classe.
 */
function HeroStat({ label, value, sub, className = '' }: { label: string; value: string; sub: string; className?: string }) {
  return (
    <div className={`min-w-0 rounded-2xl bg-black/10 backdrop-blur-sm border border-white/15 px-3 py-2.5 sm:px-4 sm:py-3 ${className}`}>
      <p className="text-xs uppercase tracking-label text-cream-200 font-semibold">{label}</p>
      {/* `break-words` e' la rete: se un giorno arriva un incasso a sei cifre,
          va a capo dentro il riquadro invece di sbordare sul vicino. */}
      <p className="text-lg sm:text-2xl font-bold leading-tight mt-0.5 break-words">{value}</p>
      <p className="text-xs text-cream-200">{sub}</p>
    </div>
  );
}

/**
 * 8/9/2026 — QUESTA TARGHETTA NON DECIDE PIU' NIENTE.
 *
 * Prima riceveva `value` e `hint` gia' cucinati da chi la chiamava, e chi la
 * chiamava sceglieva la frase con un ternario dentro la riga JSX: con la
 * lettura delle recensioni fallita `reviewCount` valeva zero, e la targhetta
 * annunciava che il negozio non ne ha nessuna — a un negozio che magari ne ha
 * trenta. Adesso riceve una `Targhetta` decisa da una funzione pura, che una
 * prova puo' eseguire. Le frasi vivono tutte in lib/letture-cruscotto.
 */
function KpiCard({ icon: Icon, tint, label, targhetta }: {
  icon: LucideIcon; tint: Tint; label: string; targhetta: Targhetta;
}) {
  return (
    <div className="bg-white border border-cream-300 rounded-2xl p-4 sm:p-5 shadow-warm-sm">
      <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${tint.bg} ${tint.fg}`}>
        <Icon size={20} strokeWidth={2.2} />
      </div>
      {/* Un trattino non dice niente a chi non vede lo schermo: quando e' un
          guasto lo nascondiamo al lettore, e a parlare resta la riga sotto. */}
      <p className="text-2xl font-bold text-ink-900 mt-3 leading-none" aria-hidden={targhetta.guasto || undefined}>
        {targhetta.valore}
      </p>
      <p className="text-sm text-ink-600 mt-1.5">{label}</p>
      <p className={`text-xs mt-1 ${targhetta.guasto ? 'font-semibold text-secondary-700' : 'text-ink-400'}`}>
        {targhetta.nota}
      </p>
    </div>
  );
}

function NavGroup({ title, hint, children }: { title: string; hint: string; tint: Tint; children: React.ReactNode }) {
  return (
    <section>
      <div className="flex items-baseline justify-between gap-3 mb-3">
        <h2 className="font-serif text-xl font-bold text-ink-900">{title}</h2>
        <span className="text-sm text-ink-400">{hint}</span>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">{children}</div>
    </section>
  );
}

function NavTile({ href, icon: Icon, title, desc, meta, tint, external }: {
  href: string; icon: LucideIcon; title: string; desc: string; meta?: string; tint: Tint; external?: boolean;
}) {
  return (
    <Link
      href={href}
      target={external ? '_blank' : undefined}
      rel={external ? 'noopener noreferrer' : undefined}
      className={`group bg-white border border-cream-300 rounded-2xl p-4 flex items-start gap-3 transition-all hover:shadow-warm ${tint.ring}`}
    >
      <div className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${tint.bg} ${tint.fg}`}>
        <Icon size={21} strokeWidth={2.2} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <p className="font-semibold text-ink-900 truncate">{title}</p>
          <ArrowRight size={16} className="text-ink-300 shrink-0 transition-all group-hover:text-primary-600 group-hover:translate-x-0.5" />
        </div>
        <p className="text-sm text-ink-500 leading-snug">{desc}</p>
        {meta && <p className="text-xs font-semibold text-ink-400 mt-1">{meta}</p>}
      </div>
    </Link>
  );
}

function TipRow({ href, icon: Icon, title, desc, external }: {
  href: string; icon: LucideIcon; title: string; desc: string; external?: boolean;
}) {
  return (
    <li>
      <Link
        href={href}
        target={external ? '_blank' : undefined}
        rel={external ? 'noopener noreferrer' : undefined}
        className="group flex items-start gap-3 rounded-xl p-2.5 -mx-1 hover:bg-cream-50 transition-colors"
      >
        <div className="w-9 h-9 rounded-lg bg-accent-100 text-accent-700 flex items-center justify-center shrink-0">
          <Icon size={18} strokeWidth={2.2} />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-ink-900">{title}</p>
          <p className="text-xs text-ink-500 leading-snug">{desc}</p>
        </div>
        <ArrowRight size={15} className="text-ink-300 shrink-0 mt-1 transition-all group-hover:text-accent-600 group-hover:translate-x-0.5" />
      </Link>
    </li>
  );
}
