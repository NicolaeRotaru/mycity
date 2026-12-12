import { NextResponse, type NextRequest } from 'next/server';
import { formatPriceFromCents } from '@/lib/format';
import { getAdminSupabase } from '@/lib/supabase/server';
import { sendEmail } from '@/lib/email/client';
import { withCronAuth } from '@/lib/api/middleware';
import { chiamataDelCalendarioFerma, rispostaDelFermo, VARIABILE_DEL_FERMO, VALORE_CHE_ACCENDE } from '@/lib/cron/fermo-dei-lavori';
import { escapeHtml } from '@/lib/html-escape';
import { ORE_PER_ACCETTARE, entroQuandoAccettare, fineDellaFascia, scadenzaAccettazione } from '@/lib/ordini/scadenza-accettazione';
import { ApiErrors } from '@/lib/api/responses';
import { logger, chiaveErroriDellOra } from '@/lib/logger';
import { lavoriFermi, lavoriInErrore, type CronHeartbeat } from '@/lib/cron-health';
import { env } from '@/lib/env';
import { dominioDeiContatti, mittenteFuoriDominio } from '@/lib/contatti-pubblici';
import { allarmiTettoSpesaAiPerIlCron } from '@/lib/ai/tettoSpesa';
import { allarmiDeiBonifici, type RigaDelBonifico } from '@/lib/rimborsi/bonifici-da-fare';
import {
  sorvegliaCancellazioni,
  type GiornataDiCassa,
  type LetturaCassa,
  type RichiestaInSospeso,
} from '@/lib/privacy/cancellazioni-in-sospeso';

/** R03-014 — Tetto di pagine per la lettura degli ordini fermi in NEW (venti ordini per pagina). */
const PAGINE_ORDINI_FERMI = 10;

export const runtime = 'nodejs';

/**
 * Cron job operational alerts — segnala anomalie ai admin via email + notifica.
 *
 * Esperti consultati:
 * - SRE: "Senza alerts proattivi gli ordini si bloccano in NEW e tu lo scopri
 *   solo quando il buyer reclama. Cron ogni 15min + email admin se trova
 *   qualcosa = early warning."
 * - Operations: "Tre red flag: ordini stuck >1h, rider fermo >30min con ordine,
 *   cash COD non riconciliato del giorno precedente."
 * - SRE (dedup): "Senza memoria, ad ogni run re-invii lo stesso alert → alert
 *   fatigue. Cooldown per (tipo+entità) via operational_alert_log."
 *
 * Cadenza: ogni 5 minuti (R29-002: il primo allarme per un ordine non accettato parte a 5 minuti). Chi la fa partire sta in `vercel.json` → `crons`.
 * A mano si chiama così:
 *   curl -X POST -H "Authorization: Bearer $CRON_SECRET" \
 *     https://yourapp.com/api/cron/operational-alerts
 * Schedule: ogni 5 minuti (per stuck), 1 ora (per riconciliazione)
 */

type AlertRow = {
  // Chiave stabile per il dedup: <TIPO>|<id entità>. NON deve contenere parti
  // variabili (es. "da N minuti"), altrimenti il cooldown non aggancia.
  key: string;
  type: string;
  detail: string;
  url?: string;
  /**
   * R33-002 — Un avviso che si ripete al massimo una volta al giorno (ATTESA_DI_UN_GIORNO_ORE), non
   * ogni sei ore: l'attesa più lunga si legge nella stessa memoria, vedi la lettura dell'attesa qui sotto.
   */
  unaVoltaAlGiorno?: boolean;
};

/**
 * R01-005 — Il conto degli errori del server che scrive il logger (lib/logger.ts, `contaErroreDelSito`):
 * stessa chiave, una per ora (UTC) e per ambiente, nello stesso Upstash del freno anti-abuso.
 * Qui si leggono l'ora in corso e quella prima.
 */
type ErroriDelSito =
  | { configurato: false }
  | { configurato: true; letti: false }
  | { configurato: true; letti: true; conteggio: number };

// R06-001 — Upstash che non risponde non tiene appeso il giro: dopo questo tempo si arrende e il
// sorvegliante dice «controllo saltato», come per ogni altra lettura fallita.
const ATTESA_MASSIMA_UPSTASH_MS = 5_000;

async function erroriDelSitoRecenti(adesso: number): Promise<ErroriDelSito> {
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (!url || !token) return { configurato: false };
  // R04-009 — Il nome del contatore lo scrive solo il logger: qui si usa quello, mai una copia.
  const chiave = chiaveErroriDellOra;
  const freno = new AbortController();
  const scatto = setTimeout(() => freno.abort(), ATTESA_MASSIMA_UPSTASH_MS);
  try {
    const res = await fetch(`${url}/pipeline`, {
      signal: freno.signal,
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify([['GET', chiave(adesso - 60 * 60_000)], ['GET', chiave(adesso)]]),
      cache: 'no-store',
    });
    if (!res.ok) return { configurato: true, letti: false };
    const righe = (await res.json()) as Array<{ result?: unknown; error?: unknown }>;
    if (!Array.isArray(righe) || righe.some((r) => r?.error)) return { configurato: true, letti: false };
    return { configurato: true, letti: true, conteggio: righe.reduce((somma, r) => somma + (Number(r?.result) || 0), 0) };
  } catch {
    return { configurato: true, letti: false };
  } finally {
    clearTimeout(scatto);
  }
}

// Non re-notifichiamo la stessa (tipo+entità) entro questa finestra.
const COOLDOWN_HOURS = 6;
// R33-002 — L'attesa degli avvisi `unaVoltaAlGiorno` (il reclamo fermo): un giorno pieno.
const ATTESA_DI_UN_GIORNO_ORE = 24;

/**
 * R06-001 (onda 2) — Gli ordini accettati e mai pronti si leggono a pagine da cinquanta, fino a venti
 * pagine (mille accettati): la fascia si confronta qui, non in SQL, e i primi cinquanta non bastano.
 */
const PAGINA_ACCETTATI = 50;
const PAGINE_ACCETTATI = 20;

/**
 * Ondata 2 (Nicola, 2/12/2026 17:15) — L'ordine accettato e mai «Pronto» passa a lui: il sito non lo
 * annulla e non rimborsa da solo (expire-stale-orders guarda solo NEW). L'allarme quindi gli dice
 * cosa fare, non solo cosa è successo. Prova: tests/unit/ondata2-accettato-mai-pronto-passa-a-nicola.test.ts.
 */
const COSA_FARE_ACCETTATO_MAI_PRONTO = "Chiama il negozio. Se non può prepararlo, annulla l'ordine a mano dalla sua pagina: il sito non lo annulla da solo.";

export const POST = withCronAuth(async (req: NextRequest): Promise<NextResponse> => {
  // 31/10/2026 — Il fermo dei lavori a orario: dopo il segreto, prima di tutto il resto (lib/cron/fermo-dei-lavori.ts).
  if (chiamataDelCalendarioFerma(req)) return rispostaDelFermo();
  let admin: ReturnType<typeof getAdminSupabase>;
  try {
    admin = getAdminSupabase();
  } catch (e) {
    return ApiErrors.unavailable(e instanceof Error ? e.message : 'config error');
  }
  const alerts: AlertRow[] = [];
  /**
   * 22/8/2026 — IL SORVEGLIANTE FALLIVA IN SILENZIO E SI REGISTRAVA COME SANO.
   *
   * Quattordici letture, e di nessuna si guardava l'esito: una che fallisce
   * lascia `data` vuoto, il ciclo non trova niente da segnalare, e il giro
   * finisce con «nessuna anomalia». Peggio: `withCronAuth` scrive il battito,
   * quindi anche il freno anti-silenzio si dichiara soddisfatto.
   *
   * E' il difetto peggiore di un sorvegliante: non che non veda: che dica di
   * aver visto. Adesso i controlli non eseguiti si contano, si dicono nella
   * risposta, e se ce ne sono la risposta e' un errore — cosi' il battito non
   * conta come «tutto guardato» e il freno anti-silenzio puo' scattare.
   */
  const controlliSaltati: string[] = [];

  // 1) Ordini stuck in NEW da piu' di 1 ora (seller non accetta = bad UX buyer)
  const oneHourAgo = new Date(Date.now() - 60 * 60_000).toISOString();
  // R03-014 — I più recenti per primi (sono quelli che non hanno ancora suonato) e a pagine: l'ordine
  // della sera per domani si scarta qui sotto, e prima venti di questi tenevano i posti agli altri.
  // Si legge finché non ci sono venti ordini da segnalare, o finiscono gli ordini, o si arriva al tetto di pagine.
  let err_stuckNew: unknown = null;
  const stuckNew: Array<{ id: string; created_at: string; seller?: { store_name?: string } | null }> = [];
  let dopoQuesto: string | null = null;
  // Il cursore è `lte`, non `lt`: più ordini possono avere lo stesso created_at a cavallo della pagina,
  // e uno stretto scarterebbe quelli rimasti. Gli ordini già letti si scartano qui, per id.
  const giaLetti = new Set<string>();
  for (let pagina = 0; pagina < PAGINE_ORDINI_FERMI && stuckNew.length < 20; pagina++) {
    let lettura = admin
      .from('orders')
      .select('id, created_at, delivery_slot, total_price, seller_id, profiles!orders_seller_id_fkey(store_name, store_hours)')
      .eq('delivery_status', 'NEW')
      .lt('created_at', oneHourAgo);
    if (dopoQuesto) lettura = lettura.lte('created_at', dopoQuesto);
    const { data: righe, error } = await lettura.order('created_at', { ascending: false }).limit(20);
    if (error) { err_stuckNew = error; break; }
    let nuovi = 0;
    for (const o of righe ?? []) {
      if (stuckNew.length >= 20) break;
      const idRiga = (o as { id: string }).id;
      if (giaLetti.has(idRiga)) continue;
      giaLetti.add(idRiga);
      nuovi++;
      const seller = (o as { profiles?: { store_name?: string; store_hours?: unknown } | null }).profiles;
      // 5/11/2026 — L'ordine della sera per la mattina dopo resta nuovo, in regola, fino all'apertura:
      // si segnala solo quando mancano meno di 30 minuti alla scadenza vera per accettarlo (la stessa
      // del giro che annulla), non a un'ora dalla nascita.
      const scadenza = scadenzaAccettazione(
        o as { created_at: string; delivery_slot?: string | null },
        ORE_PER_ACCETTARE,
        seller?.store_hours,
      );
      if (scadenza && scadenza.getTime() - Date.now() > 30 * 60_000) continue;
      stuckNew.push({ id: (o as { id: string }).id, created_at: (o as { created_at: string }).created_at, seller });
    }
    if ((righe ?? []).length < 20 || nuovi === 0) break;
    dopoQuesto = (righe as Array<{ created_at: string }>)[(righe ?? []).length - 1].created_at;
  }
  if (err_stuckNew) controlliSaltati.push('ordini fermi in NEW');

  for (const o of stuckNew) {
    const { id, seller } = o;
    const minutesStuck = Math.floor((Date.now() - new Date(o.created_at).getTime()) / 60_000);
    alerts.push({
      key: `ORDER_STUCK_NEW|${id}`,
      type: 'ORDER_STUCK_NEW',
      detail: `Ordine #${id.slice(0, 8)} da ${seller?.store_name ?? 'unknown'} bloccato in NEW da ${minutesStuck} min`,
      url: `/admin/orders/${id}`,
    });
  }

  // 1b) R14-003 — L'ORDINE CHE DOPO 5 MINUTI NESSUNO HA ANCORA ACCETTATO.
  // Il punto 1 suona solo vicino alla scadenza, e mai prima di un'ora dalla nascita: per un ordine
  // delle 12:00 il primo segnale a Nicola arrivava fra le 13:00 e le 13:15. La regola è un'altra
  // (avvisi.negozio, 1/11): finché non c'è l'app Nicola telefona al negozio a ogni ordine, e dopo
  // 5 minuti senza «Accetto» deve saperlo lui. Un avviso per ordine, una volta sola: si guardano
  // solo gli ordini nati da meno delle sei ore dell'attesa, così la chiave non risuona quando
  // l'attesa scade. Vale anche per l'ordine della sera per domani: non è «bloccato» (il punto 1
  // non suona), ma è un ordine nuovo che il negozio non ha ancora visto.
  const cinqueMinutiFa = new Date(Date.now() - 5 * 60_000).toISOString();
  const nelleOreDellAttesa = new Date(Date.now() - COOLDOWN_HOURS * 60 * 60_000).toISOString();
  const { data: daAccettare, error: err_daAccettare } = await admin
    .from('orders')
    .select('id, created_at, delivery_slot, total_price, profiles!orders_seller_id_fkey(store_name)')
    .eq('delivery_status', 'NEW')
    .lt('created_at', cinqueMinutiFa)
    .gte('created_at', nelleOreDellAttesa)
    // I più recenti per primi: sono quelli che non hanno ancora suonato.
    .order('created_at', { ascending: false })
    .limit(20);
  if (err_daAccettare) controlliSaltati.push('ordini nuovi non ancora accettati');

  for (const o of daAccettare ?? []) {
    const r = o as { id: string; created_at: string; delivery_slot?: string | null; total_price?: number | string | null; profiles?: { store_name?: string } | null };
    const minuti = Math.floor((Date.now() - new Date(r.created_at).getTime()) / 60_000);
    const totale = r.total_price != null && Number.isFinite(Number(r.total_price)) ? `, ${Number(r.total_price).toFixed(2).replace('.', ',')} €` : '';
    const fascia = r.delivery_slot ? `, ${r.delivery_slot}` : '';
    alerts.push({
      key: `ORDINE_DA_ACCETTARE|${r.id}`,
      type: 'ORDINE_DA_ACCETTARE',
      detail: `Nuovo ordine #${r.id.slice(0, 8)} da ${r.profiles?.store_name ?? 'unknown'}${totale}${fascia}: il negozio non l'ha ancora accettato dopo ${minuti} min`,
      url: `/admin/orders/${r.id}`,
    });
  }

  // 2) Rider con ordine OUT_FOR_DELIVERY ma nessun aggiornamento da 45 minuti
  const fortyFiveMinAgo = new Date(Date.now() - 45 * 60_000).toISOString();
  const { data: stuckRiders, error: err_stuckRiders } = await admin
    .from('orders')
    .select('id, rider_id, picked_up_at, profiles!orders_rider_id_fkey(full_name)')
    .eq('delivery_status', 'OUT_FOR_DELIVERY')
    .lt('picked_up_at', fortyFiveMinAgo)
    // I più recenti per primi: le consegne ferme da giorni hanno già suonato e non tengono i dieci posti
    // al fattorino fermo da poco.
    .order('picked_up_at', { ascending: false })
    .limit(10);
  if (err_stuckRiders) controlliSaltati.push('ordini senza fattorino');

  for (const o of stuckRiders ?? []) {
    const rider = (o as { profiles?: { full_name?: string } | null }).profiles;
    const id = (o as { id: string }).id;
    const minutes = Math.floor((Date.now() - new Date((o as { picked_up_at: string }).picked_up_at).getTime()) / 60_000);
    alerts.push({
      key: `RIDER_STUCK|${id}`,
      type: 'RIDER_STUCK',
      detail: `Rider ${rider?.full_name ?? 'unknown'} con ordine #${id.slice(0, 8)} in consegna da ${minutes} min`,
      url: `/admin/orders/${id}`,
    });
  }

  // 3) Contanti consegnati e non confermati da più di un'ora.
  // 5/11/2026 — Prima si guardavano solo gli ordini NATI ieri (giorno UTC): uno consegnato due giorni
  // dopo l'ordine non cadeva mai nella finestra. Conta la consegna; l'attesa di sei ore della chiave
  // evita le ripetizioni.
  const unOraFaConsegna = new Date(Date.now() - 60 * 60_000).toISOString();
  // Il giorno di ieri serve ancora alle quadrature del punto 7.
  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const { data: codMissing, error: err_codMissing } = await admin
    .from('orders')
    .select('id, total_price, rider_id, profiles!orders_rider_id_fkey(full_name)')
    .eq('payment_method', 'cod')
    .eq('delivery_status', 'DELIVERED')
    .is('cash_confirmed_at', null)
    // Consegnati da più di un'ora; un ordine consegnato senza la data della consegna conta dalla
    // nascita. I più RECENTI per primi: con più di venti arretrati, i vecchi hanno già suonato.
    .or(`delivered_at.lt.${unOraFaConsegna},and(delivered_at.is.null,created_at.lt.${unOraFaConsegna})`)
    .order('delivered_at', { ascending: false, nullsFirst: false })
    .limit(20);
  if (err_codMissing) controlliSaltati.push('incassi in contanti mancanti');

  for (const o of codMissing ?? []) {
    const rider = (o as { profiles?: { full_name?: string } | null }).profiles;
    const id = (o as { id: string }).id;
    alerts.push({
      key: `COD_NOT_CONFIRMED|${id}`,
      type: 'COD_NOT_CONFIRMED',
      detail: `Ordine COD #${id.slice(0, 8)} consegnato ma cash non confermato (rider: ${rider?.full_name ?? 'unknown'})`,
      // R33 — L'incasso si registra dalla pagina delle rimesse, non dal dettaglio dell'ordine.
      url: '/admin/cod-remittance',
    });
  }

  // 4) Negozi e fattorini con KYC pending da piu' di 48h
  // R29-019 — Si guardavano solo i negozi (`.eq('role', 'seller')`). La verifica del fattorino parte
  // da /rider/onboarding (/api/kyc/start-check) e, col fornitore della revisione manuale, resta
  // PENDING finché una persona non decide: nessuna parte del sistema la chiude da sola (il webhook
  // del fornitore non esiste). Il fattorino leggeva «verifica in corso» per sempre e nessuno lo
  // sapeva: adesso dopo 48 ore l'amministratore è avvisato anche per lui.
  // 28/11/2026 (onda 3, R16-006) — Solo chi aspetta ancora la decisione dello staff (in attesa, o vuoto
  // per le righe nate prima della colonna). Un profilo già approvato, rifiutato o sospeso restava fra
  // le «verifiche ferme» per sempre: l'approvazione non chiudeva lo stato della verifica (ora lo chiude
  // per la revisione manuale, R16-004), e le righe già decise prima di oggi restano PENDING.
  const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000).toISOString();
  const { data: kycPending, error: err_kycPending } = await admin
    .from('profiles')
    .select('id, role, store_name, full_name, kyc_provider_checked_at')
    .in('role', ['seller', 'rider'])
    .eq('kyc_provider_status', 'PENDING')
    .or('approval_status.is.null,approval_status.eq.pending')
    .lt('kyc_provider_checked_at', twoDaysAgo)
    // Le più vecchie prima: con più di 20 verifiche ferme, senza un ordine le stesse 20 terrebbero
    // sempre il posto e le altre non avviserebbero mai.
    .order('kyc_provider_checked_at', { ascending: true })
    .limit(20);
  if (err_kycPending) controlliSaltati.push('verifiche identita in attesa');

  for (const p of kycPending ?? []) {
    const r = p as { id: string; role?: string | null; store_name?: string | null; full_name?: string | null };
    const chi = r.role === 'rider' ? `Fattorino ${r.full_name ?? 'unknown'}` : `Seller ${r.store_name ?? 'unknown'}`;
    alerts.push({
      key: `KYC_PENDING_TOO_LONG|${r.id}`,
      type: 'KYC_PENDING_TOO_LONG',
      detail: `${chi} in KYC PENDING da >48h`,
      url: `/admin/users?id=${r.id}`,
    });
  }

  // 5) Divergenza denaro: payout bloccati/falliti su ordini consegnati da >1h
  const { data: payoutStuck, error: err_payoutStuck } = await admin
    .from('orders')
    .select('id, payout_status, rider_payout_status')
    .eq('delivery_status', 'DELIVERED')
    .or('payout_status.in.(PROCESSING,FAILED),rider_payout_status.in.(PROCESSING,FAILED)')
    .lt('delivered_at', oneHourAgo)
    // R03-014 — I più recenti per primi: sono quelli che non hanno ancora suonato, e oltre il tetto non si vedono.
    .order('delivered_at', { ascending: false })
    .limit(20);
  if (err_payoutStuck) controlliSaltati.push('bonifici anomali');
  for (const o of payoutStuck ?? []) {
    const r = o as { id: string; payout_status: string | null; rider_payout_status: string | null };
    alerts.push({
      key: `PAYOUT_STUCK|${r.id}`,
      type: 'PAYOUT_STUCK',
      detail: `Ordine #${r.id.slice(0, 8)} payout anomalo (seller=${r.payout_status}, rider=${r.rider_payout_status}) da >1h`,
      url: `/admin/orders/${r.id}`,
    });
  }

  // 5b) I DUE STATI IN CUI I SOLDI SI FERMANO E NESSUNO LO SA  (#167)
  //
  // Il giro guardava PROCESSING e FAILED e si fermava li'. Mancavano proprio i
  // due stati in cui oggi un pagamento resta fermo per giorni:
  //  · PENDING_SELLER_ONBOARDING — il negozio non ha completato l'attivazione
  //    dei pagamenti, e nessuno lo chiama;
  //  · AWAITING_REMITTANCE — contanti in mano al fattorino di cui nessun admin
  //    ha confermato la rimessa.
  // Un pagamento bloccato si scopriva quando telefonava il negoziante
  // arrabbiato. Su un marketplace appena partito e' il silenzio che costa un
  // negozio.
  const oneDayAgo = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
  const { data: onboardingFermi, error: err_onboardingFermi } = await admin
    .from('orders')
    .select('id, seller_id, profiles!orders_seller_id_fkey(store_name)')
    .eq('payout_status', 'PENDING_SELLER_ONBOARDING')
    .lt('created_at', oneDayAgo)
    // R03-014 — I più recenti per primi: sono quelli che non hanno ancora suonato, e oltre il tetto non si vedono.
    .order('created_at', { ascending: false })
    .limit(20);
  if (err_onboardingFermi) controlliSaltati.push('attivazioni pagamenti ferme');
  for (const o of onboardingFermi ?? []) {
    const r = o as { id: string; profiles?: { store_name?: string } | null };
    alerts.push({
      key: `PAYOUT_ONBOARDING_FERMO|${r.id}`,
      type: 'PAYOUT_ONBOARDING_FERMO',
      detail: `Ordine #${r.id.slice(0, 8)}: ${r.profiles?.store_name ?? 'il negozio'} non ha finito l'attivazione dei pagamenti, il bonifico e fermo da >24h`,
      url: `/admin/orders/${r.id}`,
    });
  }

  const quarantottOreFa = new Date(Date.now() - 48 * 60 * 60_000).toISOString();
  const { data: rimesseFerme, error: err_rimesseFerme } = await admin
    .from('orders')
    .select('id, rider_id')
    .eq('payout_status', 'AWAITING_REMITTANCE')
    .eq('delivery_status', 'DELIVERED')
    .lt('delivered_at', quarantottOreFa)
    // R03-014 — I più recenti per primi: sono quelli che non hanno ancora suonato, e oltre il tetto non si vedono.
    .order('delivered_at', { ascending: false })
    .limit(20);
  if (err_rimesseFerme) controlliSaltati.push('rimesse contanti non confermate');
  for (const o of rimesseFerme ?? []) {
    const r = o as { id: string; rider_id: string | null };
    alerts.push({
      key: `RIMESSA_NON_CONFERMATA|${r.id}`,
      type: 'RIMESSA_NON_CONFERMATA',
      detail: `Ordine #${r.id.slice(0, 8)}: contanti consegnati da >48h e rimessa mai confermata (rider ${r.rider_id?.slice(0, 8) ?? '—'})`,
      url: '/admin/orders',
    });
  }

  // 5c) Ordini fermi su «Pronto» senza fattorino: il negozio ha preparato e la
  //     merce e' li' da ore. E' lo stato terminale di ogni consegna che non
  //     trova un fattorino, e prima non lo guardava nessuno.
  const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60_000).toISOString();
  const { data: prontiFermi, error: err_prontiFermi } = await admin
    .from('orders')
    .select('id, ready_at, pickup_in_store')
    .eq('delivery_status', 'READY')
    .is('rider_id', null)
    .lt('ready_at', twoHoursAgo)
    // I più recenti per primi: i pronti dimenticati da giorni non tengono i venti posti a quello fermo da poco.
    .order('ready_at', { ascending: false })
    .limit(20);
  if (err_prontiFermi) controlliSaltati.push('ordini pronti e fermi');
  for (const o of prontiFermi ?? []) {
    const r = o as { id: string; pickup_in_store: boolean | null };
    alerts.push({
      key: `PRONTO_SENZA_FATTORINO|${r.id}`,
      type: 'PRONTO_SENZA_FATTORINO',
      detail: r.pickup_in_store
        ? `Ordine #${r.id.slice(0, 8)}: pronto da >2h e il cliente non e ancora passato a ritirarlo`
        : `Ordine #${r.id.slice(0, 8)}: pronto da >2h e nessun fattorino l'ha preso`,
      url: `/admin/orders/${r.id}`,
    });
  }

  // 5d) R06-001 — ORDINI ACCETTATI E MAI SEGNATI «PRONTO».
  //     Il negozio accetta di corsa e si dimentica «Pronto»: il fattorino non può prenderlo
  //     (prendi_ordine vuole READY), nessun giro lo fa scadere, e con la carta il cliente resta
  //     addebitato senza limite. Suona quando la fascia promessa è finita; senza una fascia
  //     leggibile (la veloce, un ordine senza fascia) dopo 2 ore dall'accettazione, o dalla nascita
  //     se l'ora dell'accettazione manca. La fascia non si confronta in SQL: si leggono gli
  //     accettati e si decide qui. I più RECENTI per primi (come il punto 3): finché niente li fa
  //     scadere, gli accettati dimenticati da giorni hanno già suonato e non devono tenere il posto
  //     a quello fermo da poco.
  //     28/11/2026 (onda 2, R06-001) — A PAGINE, NON I PRIMI CINQUANTA. La lettura prendeva solo i
  //     50 accettati più recenti: con più di 50 accettati ancora nei tempi (i «Domani» presi la sera,
  //     accettati dopo) quelli con la fascia già finita, accettati prima, restavano fuori e non
  //     suonavano mai. Ora si scorrono le pagine (sempre dai più recenti, con l'id a spareggio) fino
  //     all'ultima o a PAGINE_ACCETTATI pagine, e decide la fascia riga per riga.
  //     28/11/2026 (onda 3, R06-001) — ALL'ULTIMO RITIRO UTILE, NON ALLA FINE DELLA FASCIA. Con gli
  //     orari del negozio la merce di una fascia si ritira solo finché il negozio è aperto (l'ultimo
  //     ritiro che si può cominciare: `entroQuandoAccettare`, la stessa regola di cassa, rotte e giro
  //     notturno). Il forno che accetta la «Oggi · 13:00–16:30» e chiude alle 13 senza segnare
  //     «Pronto» ha perso il ritiro alle 12:45: l'allarme suonava alle 16:30, quasi quattro ore dopo,
  //     quando il cliente aspettava già da un pezzo. Senza orari scritti resta la fine della fascia.
  const leggiAccettati = (da: number) => {
    const q = admin
      .from('orders')
      .select('id, created_at, accepted_at, delivery_slot, profiles!orders_seller_id_fkey(store_name, store_hours)')
      .eq('delivery_status', 'ACCEPTED')
      .order('accepted_at', { ascending: false, nullsFirst: false })
      .order('id', { ascending: true });
    return da === 0 ? q.limit(PAGINA_ACCETTATI) : q.range(da, da + PAGINA_ACCETTATI - 1);
  };
  const accettatiFermi: NonNullable<Awaited<ReturnType<typeof leggiAccettati>>['data']> = [];
  let err_accettatiFermi = false;
  for (let pagina = 0; pagina < PAGINE_ACCETTATI; pagina++) {
    const { data: righe, error } = await leggiAccettati(pagina * PAGINA_ACCETTATI);
    if (error) {
      err_accettatiFermi = true;
      break;
    }
    accettatiFermi.push(...(righe ?? []));
    if ((righe ?? []).length < PAGINA_ACCETTATI) break;
  }
  if (err_accettatiFermi) controlliSaltati.push('ordini accettati e mai pronti');
  for (const o of accettatiFermi) {
    const r = o as { id: string; created_at: string; accepted_at?: string | null; delivery_slot?: string | null; profiles?: { store_name?: string; store_hours?: unknown } | null };
    const fineFascia = fineDellaFascia(r);
    // Solo con una fascia leggibile: senza (la veloce, nessuna fascia) vale la regola delle 2 ore.
    const fine = fineFascia ? (entroQuandoAccettare(r, r.profiles?.store_hours) ?? fineFascia) : null;
    const primaDellaFine = !!fine && !!fineFascia && fine.getTime() < fineFascia.getTime();
    const daQuando = new Date(r.accepted_at ?? r.created_at).getTime();
    const oltre = fine ? Date.now() - fine.getTime() : Date.now() - daQuando - 2 * 60 * 60_000;
    if (!(oltre > 0)) continue;
    const negozio = r.profiles?.store_name ?? 'unknown';
    alerts.push({
      key: `ACCETTATO_MAI_PRONTO|${r.id}`,
      type: 'ACCETTATO_MAI_PRONTO',
      detail: fine
        ? primaDellaFine
          ? `Ordine #${r.id.slice(0, 8)} da ${negozio}: accettato ma mai segnato «Pronto», e l'ultimo ritiro utile per la fascia ${r.delivery_slot} è passato da ${Math.floor(oltre / 60_000)} min (il negozio è chiuso o chiude prima della fine della fascia). ${COSA_FARE_ACCETTATO_MAI_PRONTO}`
          : `Ordine #${r.id.slice(0, 8)} da ${negozio}: accettato ma mai segnato «Pronto», e la fascia ${r.delivery_slot} è finita da ${Math.floor(oltre / 60_000)} min. ${COSA_FARE_ACCETTATO_MAI_PRONTO}`
        : `Ordine #${r.id.slice(0, 8)} da ${negozio}: accettato da ${Math.floor((Date.now() - daQuando) / 60_000)} min e mai segnato «Pronto». ${COSA_FARE_ACCETTATO_MAI_PRONTO}`,
      url: `/admin/orders/${r.id}`,
    });
  }

  // 6) Consegne in-flight stallate: ASSIGNED ma non ritirato da >30min (consegna orfana)
  //    I più recenti per primi: gli assegnati fermi da giorni non tengono i dieci posti.
  //    (Si conta ancora da `ready_at`: l'ora della presa del fattorino nella tabella non c'è.)
  const thirtyMinAgo = new Date(Date.now() - 30 * 60_000).toISOString();
  const { data: stalledAssigned, error: err_stalledAssigned } = await admin
    .from('orders')
    .select('id, ready_at, profiles!orders_rider_id_fkey(full_name)')
    .eq('delivery_status', 'ASSIGNED')
    .lt('ready_at', thirtyMinAgo)
    .order('ready_at', { ascending: false })
    .limit(10);
  if (err_stalledAssigned) controlliSaltati.push('ordini assegnati e fermi');
  for (const o of stalledAssigned ?? []) {
    const rider = (o as { profiles?: { full_name?: string } | null }).profiles;
    const id = (o as { id: string }).id;
    alerts.push({
      key: `DELIVERY_STALLED|${id}`,
      type: 'DELIVERY_STALLED',
      detail: `Ordine #${id.slice(0, 8)} ASSIGNED a ${rider?.full_name ?? 'rider'} ma non ritirato da >30min`,
      url: `/admin/orders/${id}`,
    });
  }

  // 6b) R06-001 — Ritirato dal fattorino e mai passato a «in consegna» da più di 30 minuti. La
  //     merce è già col fattorino: solo l'allarme, nessun annullo. Lettura a parte, col suo tetto:
  //     il punto 2 guarda OUT_FOR_DELIVERY e i suoi dieci posti restano suoi. I più recenti per primi.
  const { data: ritiratiFermi, error: err_ritiratiFermi } = await admin
    .from('orders')
    .select('id, picked_up_at, profiles!orders_rider_id_fkey(full_name)')
    .eq('delivery_status', 'PICKED_UP')
    .lt('picked_up_at', thirtyMinAgo)
    .order('picked_up_at', { ascending: false })
    .limit(20);
  if (err_ritiratiFermi) controlliSaltati.push('ordini ritirati e mai in consegna');
  for (const o of ritiratiFermi ?? []) {
    const r = o as { id: string; picked_up_at: string; profiles?: { full_name?: string } | null };
    const minuti = Math.floor((Date.now() - new Date(r.picked_up_at).getTime()) / 60_000);
    alerts.push({
      key: `RITIRATO_MAI_IN_CONSEGNA|${r.id}`,
      type: 'RITIRATO_MAI_IN_CONSEGNA',
      detail: `Ordine #${r.id.slice(0, 8)} ritirato da ${r.profiles?.full_name ?? 'rider'} da ${minuti} min e mai passato a «in consegna»`,
      url: `/admin/orders/${r.id}`,
    });
  }

  // 7) Riconciliazioni COD in MISMATCH (rider che non quadra)
  const { data: mismatches, error: err_mismatches } = await admin
    .from('cod_reconciliations')
    .select('rider_id, for_date, expected_cents, collected_cents')
    .eq('status', 'MISMATCH')
    .gte('for_date', yesterday)
    // R03-014 — I più recenti per primi: sono quelli che non hanno ancora suonato, e oltre il tetto non si vedono.
    .order('for_date', { ascending: false })
    .limit(20);
  if (err_mismatches) controlliSaltati.push('quadrature contanti');
  for (const m of mismatches ?? []) {
    const mm = m as { rider_id: string; for_date: string; expected_cents: number; collected_cents: number };
    alerts.push({
      key: `COD_MISMATCH|${mm.rider_id}|${mm.for_date}`,
      type: 'COD_MISMATCH',
      detail: `Riconciliazione COD rider ${mm.rider_id.slice(0, 8)} del ${mm.for_date}: atteso ${formatPriceFromCents(mm.expected_cents)} vs incassato ${formatPriceFromCents(mm.collected_cents)}`,
      url: '/admin/orders',
    });
  }

  // 8) Dead-man's switch: cron critici che hanno smesso di girare (audit 🟠-25).
  // I heartbeat sono scritti da withCronAuth; qui segnaliamo chi supera la soglia.
  const { data: heartbeats, error: err_heartbeats } = await admin.from('cron_heartbeats').select('name, last_run_at');
  if (err_heartbeats) controlliSaltati.push('battiti dei lavori periodici');

  /**
   * 22/8/2026 — IL FRENO ANTI-SILENZIO ERA DISINNESCATO.
   *
   * `staleCrons` sa distinguere «fermo da troppo» da «non e' MAI partito», e
   * per il secondo caso vuole sapere da quando esiste il sistema — altrimenti
   * non puo' dire se e' un lavoro morto o solo appena installato. Quel valore
   * non gli veniva passato: senza, il ramo «mai partito» calcola zero minuti e
   * non segnala mai niente.
   *
   * E' il caso peggiore che ci sia: un lavoro periodico configurato male, che
   * non e' partito nemmeno una volta, non ha nessun battito da confrontare —
   * quindi il sorvegliante lo guardava e taceva. Il pagamento ai negozi, le
   * email, la scadenza dei carrelli: fermi, e nessuno avvisato.
   *
   * 30/8/2026 (R183) — La regola sta adesso in `lavoriFermi`, che la condivide
   * con /api/health: due posti che decidono «fermo o no» con due conti diversi
   * si mettono d'accordo il giorno in cui uno dei due sbaglia.
   */
  const battiti = (heartbeats ?? []) as CronHeartbeat[];

  for (const c of lavoriFermi(battiti, Date.now())) {
    alerts.push({
      key: `CRON_STALE|${c.name}`,
      type: 'CRON_STALE',
      detail:
        `Cron "${c.name}" fermo da ${c.staleMin} min (soglia ${c.thresholdMin}): scheduler o deploy down?` +
        // 5/11/2026 — Col fermo acceso i lavori non scrivono il battito, di proposito: si dice.
        (process.env[VARIABILE_DEL_FERMO] !== VALORE_CHE_ACCENDE
          ? ` Attenzione: ${VARIABILE_DEL_FERMO} non è «${VALORE_CHE_ACCENDE}», i lavori a orario sono fermi di proposito e il battito vecchio è atteso.`
          : ''),
      url: '/admin/today',
    });
  }

  // 8a) 28/11/2026 (onda 3, R06-006) — IL LAVORO CHE GIRA MA NON RIESCE.
  //     Il battito c'è (il lavoro passa), ma l'ultimo giro riuscito è più vecchio della soglia:
  //     `riquadra-casse` che risponde 500 ogni notte, `release-payouts` che risponde 503 e non paga i
  //     fattorini sui contanti. Prima lo vedeva solo il registro di Vercel. La regola sta in
  //     `lavoriInErrore` (lib/cron-health.ts), coi battiti già letti qui sopra.
  for (const c of lavoriInErrore(battiti, Date.now())) {
    alerts.push({
      key: `CRON_IN_ERRORE|${c.name}`,
      type: 'CRON_IN_ERRORE',
      detail:
        `Cron "${c.name}" gira ma risponde con un errore da ${c.senzaRiuscireMin} min (soglia ${c.thresholdMin}): ` +
        `nei log di Vercel cerca «il lavoro e passato ma ha risposto con un errore» con lavoro ${c.name}.`,
      url: '/admin/today',
    });
  }

  // 8b) IL BONIFICO CHE TORNA SEMPRE IN HELD, E NESSUNO GUARDA HELD  (22/8/2026)
  //
  // Quando un trasferimento a Stripe fallisce, il codice riporta l'ordine a
  // 'HELD' perche' il giro dopo riprovi. Ma se fallisce SEMPRE — un conto
  // bloccato, un IBAN sbagliato — quell'ordine rimbalza fra HELD e PROCESSING
  // all'infinito, e nessun allarme guarda HELD: e' lo stato normale di un
  // pagamento in attesa. Il negozio non viene pagato e nessuno lo sa.
  //
  // Il giro dei bonifici parte un'ora dopo la consegna. Un ordine consegnato da
  // piu' di TRE ore e ancora trattenuto non sta aspettando: e' fermo.
  const treOreFa = new Date(Date.now() - 3 * 60 * 60_000).toISOString();
  const { data: trattenutiTroppo, error: errTrattenuti } = await admin
    .from('orders')
    .select('id, seller_id, delivered_at, profiles!orders_seller_id_fkey(store_name)')
    .eq('payout_status', 'HELD')
    .eq('payment_method', 'card')
    .eq('delivery_status', 'DELIVERED')
    .lt('delivered_at', treOreFa)
    // R03-014 — I più recenti per primi: sono quelli che non hanno ancora suonato, e oltre il tetto non si vedono.
    .order('delivered_at', { ascending: false })
    .limit(20);
  if (errTrattenuti) controlliSaltati.push('bonifici trattenuti oltre la finestra');
  for (const o of trattenutiTroppo ?? []) {
    const r = o as { id: string; profiles?: { store_name?: string } | null };
    alerts.push({
      key: `PAYOUT_TRATTENUTO|${r.id}`,
      type: 'PAYOUT_TRATTENUTO',
      detail: `Ordine #${r.id.slice(0, 8)}: consegnato da oltre 3 ore e il bonifico a ${r.profiles?.store_name ?? 'il negozio'} non e ancora partito. Il giro paga a consegna +1h: qui qualcosa lo respinge.`,
      url: `/admin/orders/${r.id}`,
    });
  }

  // 8b-bis) R04-002 — L'ORDINE PAGATO CON LA CARTA, ANNULLATO E MAI RIMBORSATO.
  //     Il giro degli ordini scaduti che muore prima del rimborso, il rimborso «non ritentabile», l'avviso
  //     agli amministratori che non si scrive: in tutti questi casi l'ordine resta annullato e pagato, e
  //     nessun giro lo riprende (quello degli scaduti cerca solo NEW). Come al punto 11, il controllo si fa
  //     sullo STATO: annullato da più di 30 minuti, carta pagata, rimborsato meno del totale sulla carta
  //     (`total_price`, lo stesso tetto di `accumula_rimborso`). Un annullato senza l'ora dell'annullo conta
  //     dalla nascita. Una volta al giorno per ordine, finché non è rimborsato.
  const { data: annullatiPagati, error: errAnnullatiPagati } = await admin
    .from('orders')
    .select('id, total_price, refunded_amount_cents, canceled_at, profiles!orders_seller_id_fkey(store_name)')
    .eq('payment_method', 'card')
    .in('payment_status', ['PAID', 'PARTIALLY_REFUNDED'])
    .eq('delivery_status', 'CANCELED')
    .or(`canceled_at.lt.${thirtyMinAgo},and(canceled_at.is.null,created_at.lt.${thirtyMinAgo})`)
    .order('canceled_at', { ascending: false, nullsFirst: false })
    .limit(50);
  if (errAnnullatiPagati) controlliSaltati.push('ordini annullati e non rimborsati');
  for (const o of annullatiPagati ?? []) {
    const r = o as { id: string; total_price?: number | string | null; refunded_amount_cents?: number | string | null; profiles?: { store_name?: string } | null };
    const totaleCents = Math.round(Number(r.total_price ?? 0) * 100);
    const rimborsatoCents = Math.max(0, Math.round(Number(r.refunded_amount_cents ?? 0)) || 0);
    if (!Number.isFinite(totaleCents) || rimborsatoCents >= totaleCents) continue;
    alerts.push({
      key: `ANNULLATO_NON_RIMBORSATO|${r.id}`,
      type: 'ANNULLATO_NON_RIMBORSATO',
      detail: `Ordine #${r.id.slice(0, 8)} da ${r.profiles?.store_name ?? 'unknown'}: pagato con la carta e annullato, ma rimborsati solo ${formatPriceFromCents(rimborsatoCents)} su ${formatPriceFromCents(totaleCents)}. Controlla su Stripe e rimborsa il resto a mano.`,
      url: `/admin/orders/${r.id}`,
      unaVoltaAlGiorno: true,
    });
  }

  // 8b-ter) R04-002 — LO STORNO DEL BONIFICO AL NEGOZIO NON RIUSCITO (REVERSAL_FAILED).
  //     Il cliente ha avuto i soldi, dal negozio non sono rientrati: l'avviso nasce una volta sola nel
  //     momento dello storno, e se non si scrive non lo sa nessuno. Si guarda lo stato, una volta al giorno
  //     per ordine, finché qualcuno non lo recupera.
  const { data: stornoFallito, error: errStornoFallito } = await admin
    .from('orders')
    .select('id, reversal_error, profiles!orders_seller_id_fkey(store_name)')
    .eq('payout_status', 'REVERSAL_FAILED')
    .order('created_at', { ascending: false })
    .limit(50);
  if (errStornoFallito) controlliSaltati.push('storni dei bonifici non riusciti');
  for (const o of stornoFallito ?? []) {
    const r = o as { id: string; reversal_error?: string | null; profiles?: { store_name?: string } | null };
    alerts.push({
      key: `STORNO_FALLITO|${r.id}`,
      type: 'STORNO_FALLITO',
      detail: `Ordine #${r.id.slice(0, 8)}: lo storno del bonifico a ${r.profiles?.store_name ?? 'il negozio'} non è riuscito${r.reversal_error ? ` (${r.reversal_error.slice(0, 120)})` : ''}. Il cliente è stato rimborsato, la quota del negozio va ripresa a mano: guarda prima su Stripe (Connect → il bonifico → Storni).`,
      url: `/admin/orders/${r.id}`,
      unaVoltaAlGiorno: true,
    });
  }

  // 8c) GLI EVENTI STRIPE RIMASTI A META'  (22/8/2026)
  //
  // Ogni evento di Stripe viene scritto in `stripe_event_log` e marcato
  // `processed` solo quando il gestore e' arrivato in fondo. Una riga che resta
  // `processed=false` e' un pagamento, un rimborso o una contestazione che il
  // sito non ha finito di lavorare — e nessuno la guardava. E' il posto dove
  // «i soldi sono entrati e l'ordine non esiste» resta in silenzio.
  const trentaMinutiFa = new Date(Date.now() - 30 * 60_000).toISOString();
  // La riga porta l'ora in cui il turno e' stato preso (`claimed_at`, scritta
  // all'inserimento): su questa tabella non esiste `created_at`, ed e' proprio
  // il tipo di svista che il controllo in tests/unit/nessuna-colonna-che-non-esiste
  // e' li' a fermare.
  const { data: eventiFermi, error: errEventi } = await admin
    .from('stripe_event_log')
    .select('event_id, type, claimed_at')
    .eq('processed', false)
    .lt('claimed_at', trentaMinutiFa)
    // R03-014 — I più recenti per primi: sono quelli che non hanno ancora suonato, e oltre il tetto non si vedono.
    .order('claimed_at', { ascending: false })
    .limit(20);
  if (errEventi) controlliSaltati.push('eventi Stripe non lavorati');
  for (const e of eventiFermi ?? []) {
    const r = e as { event_id: string; type: string | null };
    alerts.push({
      key: `STRIPE_EVENT_NON_LAVORATO|${r.event_id}`,
      type: 'STRIPE_EVENT_NON_LAVORATO',
      detail: `Evento Stripe ${r.type ?? '?'} (${r.event_id.slice(0, 14)}) ricevuto da oltre 30 minuti e mai lavorato fino in fondo.`,
      url: '/admin/orders',
    });
  }

  // 9) Backlog coda email (audit 🟡-9): se send-emails non gira o Resend è giù,
  // le email lifecycle si accumulano. Segnaliamo se troppe restano non inviate.
  const emailBacklogCutoff = new Date(Date.now() - 30 * 60_000).toISOString();
  const { count: emailBacklog, error: err_emailBacklog } = await admin
    .from('email_queue')
    .select('id', { count: 'exact', head: true })
    .is('sent_at', null)
    .is('cancelled_at', null)
    .lte('send_at', emailBacklogCutoff);
  // 5/11/2026 — Una coda che non si legge non è una coda vuota.
  if (err_emailBacklog) controlliSaltati.push('coda email');
  if ((emailBacklog ?? 0) >= 50) {
    alerts.push({
      // 5/11/2026 — Chiave fissa: con l'ora dentro, l'attesa di sei ore non agganciava mai e
      // l'allarme tornava ogni ora.
      key: 'EMAIL_BACKLOG',
      type: 'EMAIL_BACKLOG',
      detail: `Coda email: ${emailBacklog} messaggi non inviati da oltre 30 min. send-emails fermo o Resend down?`,
      url: '/admin/today',
    });
  }

  /**
   * 10) Resi aperti da troppo tempo.
   *
   * 27/8/2026 (R042) — QUI NON C'ERA NESSUN CONTROLLO SUI RESI, e un reso
   * aperto tiene fermo il bonifico dell'ordine: il giro dei bonifici esclude
   * gli ordini con un reso in REQUESTED, APPROVED, SHIPPED_BACK o RECEIVED.
   * Un cliente apre un reso, il negozio lo approva e aspetta la merce
   * indietro: da quel momento quei soldi sono fermi, e se il reso poi non
   * arriva o si chiude di persona non lo sposta piu' nessuno. Il negozio vede
   * «in attesa» senza scadenza e telefona.
   */
  const setteGiorniFa = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const { data: resiFermi, error: err_resiFermi } = await admin
    .from('returns')
    .select('id, order_id, status, created_at')
    .in('status', ['REQUESTED', 'APPROVED', 'SHIPPED_BACK', 'RECEIVED'])
    .lt('created_at', setteGiorniFa)
    .order('created_at', { ascending: true })
    .limit(20);
  if (err_resiFermi) controlliSaltati.push('resi aperti da troppo tempo');

  for (const r of resiFermi ?? []) {
    const giorni = Math.floor((Date.now() - new Date(r.created_at as string).getTime()) / 86_400_000);
    alerts.push({
      key: `RESO_FERMO|${r.id}`,
      type: 'RESO_FERMO',
      detail: `Reso #${String(r.id).slice(0, 8)} fermo in ${r.status} da ${giorni} giorni: il bonifico dell ordine #${String(r.order_id).slice(0, 8)} resta bloccato finche' non si chiude.`,
      url: `/admin/orders/${r.order_id}`,
    });
  }

  /**
   * 10b) I RECLAMI APERTI DA PIÙ DI UN GIORNO.
   *
   * R33-002 — Un reclamo aperto o in esame tiene fermo il bonifico al negozio: il giro dei bonifici
   * salta l'ordine finché il reclamo non si decide (release-payouts, OPEN_DISPUTE_STATUSES). Alla
   * nascita l'amministratore riceve un avviso (/api/disputes), uno solo: se si perde fra gli altri,
   * il reclamo resta lì e il negozio aspetta i suoi soldi senza una scadenza. Dopo 24 ore il
   * sorvegliante lo ricorda all'amministratore, una volta al giorno per reclamo, finché non è deciso.
   */
  const { data: reclamiFermi, error: err_reclamiFermi } = await admin
    .from('disputes')
    .select('id, order_id, status, created_at')
    .in('status', ['open', 'under_review'])
    .lt('created_at', oneDayAgo)
    // I più vecchi per primi: sono quelli che il negozio aspetta da più tempo.
    .order('created_at', { ascending: true })
    .limit(50);
  if (err_reclamiFermi) controlliSaltati.push('reclami aperti da più di un giorno');

  for (const d of reclamiFermi ?? []) {
    const r = d as { id: string; order_id: string; status: string; created_at: string };
    const ore = Math.floor((Date.now() - new Date(r.created_at).getTime()) / 3_600_000);
    const daQuanto = ore < 48 ? `${ore} ore` : `${Math.floor(ore / 24)} giorni`;
    alerts.push({
      key: `RECLAMO_FERMO|${r.id}`,
      type: 'RECLAMO_FERMO',
      detail: `Reclamo #${String(r.id).slice(0, 8)} sull'ordine #${String(r.order_id).slice(0, 8)} ${r.status === 'under_review' ? 'in esame' : 'aperto'} da ${daQuanto}: il bonifico al negozio resta fermo finché non lo decidi.`,
      url: '/admin/disputes',
      unaVoltaAlGiorno: true,
    });
  }

  /**
   * 11) LE RICHIESTE DI CANCELLAZIONE ACCOUNT CHE NESSUNO HA ESEGUITO.
   *
   * 3/9/2026 — Chi chiede di essere cancellato aspetta sette giorni (il periodo
   * di ripensamento, scritto nella pagina del suo account) e poi il giro
   * notturno lo cancella. Se quel giro non gira, o gira e fallisce, la persona
   * resta nel database e nessuno lo sa: e' una richiesta fatta per legge (GDPR
   * art. 17) che non e' stata onorata, ed e' esattamente il tipo di guasto che
   * si scopre in un controllo, non da soli.
   *
   * Il controllo si fa sullo STATO, non sull'evento: si guarda chi e' ancora
   * qui, non chi ha risposto male stanotte. E' l'unica forma che regge anche
   * quando il lavoro notturno non parte affatto — il caso in cui un allarme
   * scritto dentro quel lavoro non partirebbe nemmeno lui.
   *
   * Nove giorni = i sette del ripensamento piu' due notti di tentativi. Prima
   * non c'e' niente da guardare: la richiesta sta solo aspettando il suo turno.
   */
  /**
   * 8/9/2026 — E QUI SUONAVA ANCHE PER I RINVII CHE ABBIAMO DECISO NOI.
   *
   * Questo controllo guardava solo `deletion_requested_at` e non escludeva
   * niente. Il giro notturno, nello stesso lotto, dichiara invece che il
   * fattorino con la cassa contanti aperta e' un rinvio VOLUTO e non deve
   * svegliare nessuno (`lib/cron-cancellazioni.ts`). Per lo stesso fattorino,
   * ogni giorno, arrivava un avviso che diceva «o fallisce, o non gira»: le due
   * cose che NON stavano succedendo. E per chi non versa mai non si spegneva
   * mai. La definizione condivisa di «non eseguita» sta adesso in
   * `lib/privacy/cancellazioni-in-sospeso.ts`, dove una prova la puo' eseguire.
   */
  const noveGiorniFa = new Date(Date.now() - 9 * 86_400_000).toISOString();
  const { data: cancellazioniInSospeso, error: errCancellazioni } = await admin
    .from('profiles')
    // `id` serve per accoppiare la persona alla sua cassa contanti: senza, il
    // sorvegliante non sa distinguere un guasto da un rinvio deciso da noi.
    .select('id, deletion_requested_at')
    .not('deletion_requested_at', 'is', null)
    .lt('deletion_requested_at', noveGiorniFa)
    .order('deletion_requested_at', { ascending: true })
    .limit(50);
  if (errCancellazioni) controlliSaltati.push('richieste di cancellazione account rimaste in sospeso');
  const righeInSospeso = (cancellazioniInSospeso ?? []) as {
    id?: string | null;
    deletion_requested_at: string;
  }[];
  const inSospeso: RichiestaInSospeso[] = righeInSospeso.map((r) => ({
    userId: typeof r.id === 'string' ? r.id : null,
    chiestaIl: r.deletion_requested_at,
  }));

  // La cassa si legge SOLO se c'e' qualcuno da valutare: nel caso normale —
  // nessuna richiesta in sospeso — questa query non parte nemmeno.
  let cassa: LetturaCassa = { letta: true, giornate: [] };
  const idsInSospeso = inSospeso.map((r) => r.userId).filter((id): id is string => id !== null);
  if (idsInSospeso.length > 0) {
    const { data: giornateCassa, error: errCassa } = await admin
      .from('cod_reconciliations')
      .select('rider_id, remitted_at, collected_cents, status')
      .in('rider_id', idsInSospeso)
      .is('remitted_at', null)
      // 5/11/2026 — Un tetto, come tutte le altre letture di questo giro.
      .limit(500);
    if (errCassa) {
      // Una cassa che non si legge NON e' un rinvio deciso da noi: non esclude
      // nessuno, e il giro non si dichiara sano.
      controlliSaltati.push('cassa contanti di chi aspetta la cancellazione');
      cassa = { letta: false, perche: errCassa.message };
    } else {
      cassa = {
        letta: true,
        giornate: ((giornateCassa ?? []) as Array<Record<string, unknown>>).map(
          (g): GiornataDiCassa => ({
            riderId: String(g.rider_id),
            remittedAt: (g.remitted_at as string | null) ?? null,
            collectedCents: (g.collected_cents as number | null) ?? null,
            status: (g.status as string | null) ?? null,
          }),
        ),
      };
    }

    // 28/11/2026 (onda 3, R06-011) — I CONTANTI ANCORA IN TASCA SI CONTANO ANCHE DAGLI ORDINI.
    // La conferma della rimessa di UN ordine scriveva `remitted_at` su tutta la giornata, anche con un
    // altro incasso dello stesso giorno ancora in attesa (la corregge 999v, da applicare): per
    // il registro quei contanti non c'erano più, la guardia della cancellazione (999n, dagli ordini)
    // rinviava lo stesso, e qui suonava «nessuna ragione nostra». Come la guardia: gli ordini in
    // contanti consegnati e non ancora rimessi, e quelli in strada con l'incasso già dichiarato.
    if (cassa.letta) {
      const { data: ancoraInTasca, error: errInTasca } = await admin
        .from('orders')
        .select('rider_id, cash_collected_cents, cash_confirmed_at, delivery_status, payout_status')
        .in('rider_id', idsInSospeso)
        .eq('payment_method', 'cod')
        .in('delivery_status', ['DELIVERED', 'PICKED_UP', 'OUT_FOR_DELIVERY'])
        // I consegnati solo se ancora da rimettere; quelli in strada tutti (pochi), l'incasso si guarda qui sotto.
        .or('payout_status.eq.AWAITING_REMITTANCE,delivery_status.neq.DELIVERED')
        .limit(500);
      if (errInTasca) {
        // Il registro letto resta: senza gli ordini si esclude di meno, cioè si avvisa di più.
        controlliSaltati.push('contanti ancora da versare negli ordini di chi aspetta la cancellazione');
      } else {
        for (const o of (ancoraInTasca ?? []) as Array<Record<string, unknown>>) {
          if (!o.rider_id) continue;
          const daRimettere = o.delivery_status === 'DELIVERED' && o.payout_status === 'AWAITING_REMITTANCE';
          const incassatoInStrada = o.delivery_status !== 'DELIVERED' && !!o.cash_confirmed_at;
          if (!daRimettere && !incassatoInStrada) continue;
          cassa.giornate.push({
            riderId: String(o.rider_id),
            remittedAt: null,
            // Un incasso senza cifra scritta conta lo stesso: i contanti ci sono.
            collectedCents: Math.max(1, Number(o.cash_collected_cents ?? 0) || 0),
            status: null,
          });
        }
      }
    }
  }

  const sorveglianza = sorvegliaCancellazioni(inSospeso, cassa, Date.now());
  if (sorveglianza.riga) {
    alerts.push({
      // R03-015 — Chiave stabile (senza il conto e senza la data UTC) e l'attesa di un giorno: l'avviso torna
      // una volta al giorno finche' non e' risolto. Con la data nella chiave valeva l'attesa di sei ore:
      // quattro avvisi al giorno, e per una cancellazione che e' un obbligo di legge.
      key: 'CANCELLAZIONE_NON_ESEGUITA',
      type: 'CANCELLAZIONE_NON_ESEGUITA',
      detail: sorveglianza.riga,
      url: '/admin/users',
      unaVoltaAlGiorno: true,
    });
  }

  /**
   * 12) IL MITTENTE DELLE EMAIL SU UN DOMINIO CHE NON E' QUELLO DEL SITO.
   *
   * Il sito pubblicava quattordici indirizzi su `@mycity.it` e viveva su
   * `mycity-marketplace.com`: due caselle di posta diverse, su due fornitori
   * diversi (mycity.it ha gli MX su Zoho). Adesso gli indirizzi nascono tutti da
   * `lib/contatti-pubblici.ts`, ma il dominio da cui la posta PARTE lo decide
   * `RESEND_FROM`, che sta su Vercel e il codice non controlla.
   *
   * Se i due si separano, non si rompe niente in modo visibile: la email parte,
   * Resend la consegna, e il filtro antispam del destinatario la mette da parte
   * perche' il mittente non c'entra con il sito da cui ha comprato. Non lo dice
   * nessun log. Questo e' l'unico posto da cui si puo' vedere.
   */
  const scollamentoMittente = mittenteFuoriDominio(env.resendFrom(), dominioDeiContatti());
  if (scollamentoMittente) {
    alerts.push({
      // R03-015 — Senza la data UTC e con l'attesa di un giorno: prima tornava ogni sei ore.
      key: `MITTENTE_FUORI_DOMINIO|${scollamentoMittente.mittente}`,
      type: 'MITTENTE_FUORI_DOMINIO',
      detail: scollamentoMittente.riga,
      url: '/admin/today',
      unaVoltaAlGiorno: true,
    });
  }

  /**
   * 13) R03-004 (20/11/2026) — IL REGISTRATORE DEGLI ERRORI SPENTO.
   *
   * Senza la chiave pubblica di Sentry (DSN) gli errori del sito restano nei log di Vercel e
   * `logger.error` non li manda a nessuno: anche gli errori che questo stesso giro scrive (un
   * controllo saltato, una campanella non scritta) li leggerebbe solo chi apre quei log. Questo è un
   * canale che non dipende da quella chiave (campanella ed email), quindi lo dice qui, una volta al
   * giorno finché non si accende. Solo sul sito vero: le anteprime il registratore possono non
   * averlo. La regola della chiave è la stessa di sentry.server.config.ts (server) e di
   * instrumentation-client.ts (browser, solo `NEXT_PUBLIC_SENTRY_DSN`).
   */
  if (process.env.VERCEL_ENV === 'production') {
    const dsnDelBrowser = process.env.NEXT_PUBLIC_SENTRY_DSN?.trim();
    const registratoreServer = !!dsnDelBrowser || !!process.env.SENTRY_DSN?.trim();
    // 28/11/2026 (onda 3, R16-001) — Col registratore spento, l'unico che vede gli errori del server
    // è il conto dell'allarme 14 (ERRORI_DEL_SITO), che vive in Upstash: senza le sue due variabili
    // non conta niente. Si dice quale dei due casi è, invece della stessa frase per tutti e due.
    const contoDegliErrori = !!process.env.UPSTASH_REDIS_REST_URL?.trim() && !!process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
    if (!registratoreServer || !dsnDelBrowser) {
      alerts.push({
        // Chiave stabile, una per caso (spento del tutto / spento nel browser), e l'attesa di un giorno.
        // Con la data UTC dentro, la chiave cambiava alla mezzanotte UTC e non a quella italiana, e
        // valeva l'attesa di sei ore: fino a quattro avvisi al giorno.
        key: `REGISTRATORE_ERRORI_SPENTO|${!registratoreServer ? 'ovunque' : 'browser'}`,
        type: 'REGISTRATORE_ERRORI_SPENTO',
        detail: !registratoreServer
          ? contoDegliErrori
            ? 'Il registratore degli errori (Sentry) è spento: gli errori del server li conto io e li dico con l\'allarme ERRORI_DEL_SITO, i dettagli restano nei log di Vercel. Per averli tutti: metti su Vercel NEXT_PUBLIC_SENTRY_DSN e rifai il deploy (runbook, «Registratore degli errori»).'
            : 'Il registratore degli errori (Sentry) è spento e nessuno conta gli errori del server: manca anche Upstash, quindi l\'allarme ERRORI_DEL_SITO non può suonare. Un errore del sito non lo vede nessuno. Metti su Vercel NEXT_PUBLIC_SENTRY_DSN, oppure UPSTASH_REDIS_REST_URL e UPSTASH_REDIS_REST_TOKEN, e rifai il deploy (runbook, «Registratore degli errori»).'
          : 'Il registratore degli errori (Sentry) è acceso solo sul server: gli errori nelle pagine dei clienti non arrivano. Metti su Vercel NEXT_PUBLIC_SENTRY_DSN (lo stesso valore di SENTRY_DSN) e rifai il deploy.',
        url: '/admin/today',
        unaVoltaAlGiorno: true,
      });
    }
  }

  /**
   * 14) R01-005 (21/11/2026) — GLI ERRORI DEL SITO, COL REGISTRATORE SPENTO.
   *
   * Il registratore (Sentry) resta spento per scelta: senza la sua chiave un errore del sito finiva
   * solo nei log di Vercel e non lo vedeva nessuno. Il logger conta ogni errore del server
   * (lib/logger.ts, nello stesso Upstash del freno anti-abuso, nessuna chiave nuova) e qui
   * il conto delle ultime due ore, se c'è, diventa un allarme in campanella e per email: un canale
   * che non dipende dalla chiave che manca. Col registratore acceso ci pensa lui.
   */
  if (!process.env.NEXT_PUBLIC_SENTRY_DSN?.trim() && !process.env.SENTRY_DSN?.trim()) {
    const errori = await erroriDelSitoRecenti(Date.now());
    if (errori.configurato && !errori.letti) controlliSaltati.push('conto degli errori del sito');
    if (errori.configurato && errori.letti && errori.conteggio > 0) {
      alerts.push({
        key: 'ERRORI_DEL_SITO',
        type: 'ERRORI_DEL_SITO',
        detail: `Nelle ultime due ore il sito ha registrato ${errori.conteggio} ${errori.conteggio === 1 ? 'errore' : 'errori'} sul server. Il registratore degli errori (Sentry) è spento: i dettagli li trovi nei log di Vercel (Logs, livello «error»). Runbook, «Registratore degli errori».`,
        url: '/admin/today',
      });
    }
  }

  /**
   * 15) R13-004 (22/11/2026) — IL TETTO DI SPESA AI CONTATO DA UNA COPIA SOLA.
   *
   * L'ora di tolleranza del conto condiviso si contava solo nella memoria della copia che serve le
   * richieste AI: su Vercel le copie vivono poco e l'allarme poteva non arrivare mai. La funzione che
   * ricorda l'inizio del guasto nel database (lib/ai/tettoSpesa.ts) era pronta, ma non la chiamava
   * nessuno: adesso la chiama questo giro, ogni volta. Senza tetto configurato non dice niente.
   */
  try {
    alerts.push(...(await allarmiTettoSpesaAiPerIlCron()));
  } catch (e) {
    logger.error('[operational-alerts] allarme del tetto di spesa AI non letto', { motivo: e instanceof Error ? e.message : String(e) });
    controlliSaltati.push('tetto di spesa AI');
  }

  /**
   * 16) Onda 2 (R05-004) — I BONIFICI DI RIMBORSO AL CLIENTE VICINI AI 14 GIORNI, O OLTRE.
   *
   * La pagina /admin/bonifici-rimborso li mette in evidenza, ma solo a chi la apre: qui il sorvegliante
   * avvisa a 3 giorni o meno dal termine e a termine passato, una volta al giorno finché il bonifico non
   * è «Fatto» (lib/rimborsi/bonifici-da-fare.ts, `allarmiDeiBonifici`). Per i resi il termine parte dalla
   * richiesta, per i reclami dalla data che dice PARTENZA_DEL_TERMINE_DEI_RECLAMI (migrazione 999o;
   * senza, il reclamo ha il termine sconosciuto e resta solo in evidenza sulla pagina).
   * La lettura è della migrazione 910: finché non è applicata la funzione non c'è (PGRST202 / 42883) e il
   * controllo tace, come prima, senza far risultare incompleto ogni giro. Ogni altro errore è un controllo saltato.
   */
  try {
    const { data, error } = await admin.rpc('admin_bonifici_rimborso');
    if (error) {
      const codice = (error as { code?: string }).code;
      if (codice === 'PGRST202' || codice === '42883') {
        logger.warn('[operational-alerts] bonifici di rimborso: migrazione 910 non ancora applicata, controllo spento');
      } else {
        throw new Error(error.message);
      }
    } else if (!Array.isArray(data)) {
      throw new Error('bonifici di rimborso: esito non previsto');
    } else {
      alerts.push(...allarmiDeiBonifici(data as RigaDelBonifico[], new Date()));
    }
  } catch (e) {
    logger.error('[operational-alerts] bonifici di rimborso non letti', { motivo: e instanceof Error ? e.message : String(e) });
    controlliSaltati.push('bonifici di rimborso');
  }

  /**
   * 5/11/2026 — UN CONTROLLO SALTATO NON BUTTA VIA GLI ALLARMI VERI.
   *
   * Prima, con un solo controllo illeggibile, il giro rispondeva 500 subito: prima della campanella
   * e dell'email, quindi anche l'ordine fermo trovato da un altro controllo non arrivava a nessuno.
   * Adesso gli allarmi trovati partono, con uno in più che dice cosa non si è potuto guardare, e il
   * giro risponde comunque errore (il battito non conta come «tutto guardato»).
   */
  const incompleto = controlliSaltati.length > 0;
  if (incompleto) {
    logger.error('[cron] sorvegliante incompleto: NON dichiarare sano quello che non ha guardato', {
      saltati: controlliSaltati,
    });
    alerts.push({
      // R03-015 — Senza la data UTC e con l'attesa di un giorno: prima tornava ogni sei ore.
      key: 'SORVEGLIANTE_INCOMPLETO',
      type: 'SORVEGLIANTE_INCOMPLETO',
      detail: `Il sorvegliante non ha potuto guardare: ${controlliSaltati.join(', ')}.`,
      url: '/admin/today',
      unaVoltaAlGiorno: true,
    });
  }
  /** Quello che non è andato nei canali (campanella, memoria dell'attesa): si dice nella risposta. */
  const problemi: string[] = [];
  const stato = () => (incompleto || problemi.length > 0 ? 500 : 200);

  if (alerts.length === 0) {
    return NextResponse.json({
      ok: true,
      alerts: 0,
      controlliSaltati,
      // Un rinvio deciso da noi non e' un'anomalia e non suona; ma chi apre
      // questa rotta a mano deve poter vedere che c'e', invece di dedurre dal
      // silenzio che non ci sia nessuno in attesa.
      cancellazioniRinviate: sorveglianza.rinviate.length,
      message: 'No anomalies detected',
    });
  }

  // Dedup: scarta gli alert la cui (tipo+entità) è già stata notificata entro
  // il cooldown. Evita di re-inviare lo stesso avviso ad ogni run (alert fatigue).
  const cutoff = new Date(Date.now() - COOLDOWN_HOURS * 60 * 60_000).toISOString();
  const keys = alerts.map((a) => a.key);
  const { data: recent, error: errRecent } = await leggiLeChiaviInviate(admin, keys, cutoff);
  if (errRecent) {
    // Meglio un doppione che un silenzio: si manda, ma si dice.
    logger.error('[operational-alerts] attesa di sei ore non letta: si avvisa lo stesso', { motivo: errRecent.message });
    problemi.push('attesa di sei ore non letta');
  }
  const recentSet = new Set((recent ?? []).map((r: { alert_key: string }) => r.alert_key));
  // R33-002 — Gli avvisi `unaVoltaAlGiorno` guardano più indietro, nella stessa memoria e per tutti e
  // due i canali: un invio di dieci ore fa li tiene ancora fermi. Il turno (`prendiIlTurno`) resta
  // quello di tutti: una chiave più vecchia di un giorno è anche più vecchia di sei ore.
  const alGiorno = alerts.filter((a) => a.unaVoltaAlGiorno).map((a) => a.key);
  if (alGiorno.length > 0) {
    const unGiornoFa = new Date(Date.now() - ATTESA_DI_UN_GIORNO_ORE * 60 * 60_000).toISOString();
    const { data: delGiorno, error: errGiorno } = await leggiLeChiaviInviate(admin, alGiorno, unGiornoFa);
    if (errGiorno) {
      logger.error('[operational-alerts] attesa di un giorno non letta: si avvisa lo stesso', { motivo: errGiorno.message });
      problemi.push('attesa di un giorno non letta');
    }
    for (const r of (delGiorno ?? []) as Array<{ alert_key: string }>) recentSet.add(r.alert_key);
  }
  const fresh = alerts.filter((a) => !recentSet.has(a.key));
  // La campanella ha la sua memoria: vedi `chiaveCampanella` in fondo al file.
  // 5/11/2026 — Si guarda su TUTTI gli allarmi, non solo su quelli freschi per l'email: se l'email
  // era partita e la campanella no, l'allarme non era più «fresco» e la campanella taceva sei ore.
  const daSuonare = alerts.filter((a) => !recentSet.has(chiaveCampanella(a.key)));

  if (fresh.length === 0 && daSuonare.length === 0) {
    return NextResponse.json(
      {
        ok: stato() === 200,
        alerts: alerts.length,
        fresh: 0,
        controlliSaltati,
        ...(problemi.length ? { problemi } : {}),
        message: 'Anomalie presenti ma già notificate di recente (cooldown attivo)',
      },
      { status: stato() },
    );
  }

  /**
   * 27/8/2026 (R183) — LE NOTIFICHE IN-APP SI CREANO PRIMA DELL'INVIO EMAIL.
   *
   * Stavano dopo, e se l'invio falliva la funzione usciva con 500 senza
   * arrivarci: con Resend giu' non arrivava proprio niente, nemmeno nel
   * pannello. Ed e' esattamente il caso che questo lavoro deve sorvegliare —
   * l'allarme EMAIL_BACKLOG dice testualmente «send-emails fermo o Resend
   * down?» — quindi il recapito che salta e' quello piu' probabile.
   *
   * 31/10/2026 — E PRIMA ANCHE DEL CONTROLLO SU SUPPORT_EMAIL. La cura del 27/8
   * si fermava a meta': senza la casella degli allarmi la rotta usciva con 500
   * qualche riga piu' giu', prima di arrivare qui, e la campanella non suonava.
   * Un canale rotto non deve spegnere l'altro.
   *
   * 31/10/2026 — LA CAMPANELLA HA UNA MEMORIA SUA. L'attesa di sei ore si
   * scrive solo se l'email parte davvero (27/10), e il giro corre ogni 15
   * minuti: con la posta giu' ogni giro ritrovava gli stessi allarmi «freschi»
   * e la campanella suonava di nuovo — 96 avvisi al giorno per amministratore,
   * proprio mentre la posta non va. Adesso la campanella segna il suo invio
   * sotto `CAMPANELLA|<chiave>` e suona una volta ogni sei ore per allarme;
   * l'email, che e' quella che non e' partita, si ritenta a ogni giro.
   *
   * 5/11/2026 — Gli esiti della lettura degli amministratori, della campanella e della sua memoria
   * si leggono: se uno non va, la risposta lo dice e il giro non si dichiara sano.
   */
  if (daSuonare.length > 0) {
    const { data: admins, error: errAdmins } = await admin.from('profiles').select('id').eq('role', 'admin').limit(10);
    if (errAdmins) {
      logger.error('[operational-alerts] amministratori non letti: campanella non suonata', { motivo: errAdmins.message });
      problemi.push('amministratori non letti: campanella non suonata');
    } else if (admins && admins.length > 0) {
      // R14-011 — Prima il turno, poi la campanella: suona solo chi l'ha preso (vedi `prendiIlTurno`).
      const turno = await prendiIlTurno(admin, daSuonare.map((a) => chiaveCampanella(a.key)), cutoff);
      if (turno.errore) {
        // Meglio un doppione che un silenzio: si suona, ma si dice.
        logger.error('[operational-alerts] turno della campanella non preso: si suona lo stesso', { motivo: turno.errore });
        problemi.push('turno della campanella non preso');
      }
      const mie = daSuonare.filter((a) => turno.presi.has(chiaveCampanella(a.key)));
      if (mie.length > 0) {
        const notifications = admins.map((a: { id: string }) => ({
          user_id: a.id,
          // #33 — categoria 'system': un allarme operativo non e' una promozione e
          // non si spegne con gli interruttori del marketing.
          category: 'system',
          title: `${mie.length} alert operativi`,
          body: mie.slice(0, 3).map((al) => al.detail).join('; '),
          link: '/admin/today',
        }));
        const esitoCampanella = await admin.from('notifications').insert(notifications);
        if (esitoCampanella?.error) {
          // Il turno si restituisce: il giro dopo ci riprova invece di tacere sei ore.
          logger.error('[operational-alerts] campanella non scritta: si ritenta al prossimo giro', {
            motivo: esitoCampanella.error.message, anomalie: mie.length,
          });
          problemi.push('campanella non scritta');
          const nonLiberato = await liberaIlTurno(admin, turno.scritti);
          if (nonLiberato) {
            logger.error('[operational-alerts] turno della campanella non restituito: tace fino a sei ore', { motivo: nonLiberato });
            problemi.push('turno della campanella non restituito');
          }
        } else {
          const esitoMemoria = await admin
            .from('operational_alert_log')
            .upsert(
              mie.map((a) => ({ alert_key: chiaveCampanella(a.key), last_sent_at: new Date().toISOString() })),
              { onConflict: 'alert_key' },
            );
          if (esitoMemoria?.error) {
            logger.error('[operational-alerts] attesa della campanella non registrata', { motivo: esitoMemoria.error.message });
            problemi.push('attesa della campanella non registrata');
          }
        }
      }
    }
  }

  if (fresh.length === 0) {
    return NextResponse.json(
      {
        ok: stato() === 200,
        alerts: alerts.length,
        fresh: 0,
        controlliSaltati,
        ...(problemi.length ? { problemi } : {}),
        message: 'Email già mandate di recente (cooldown attivo); campanella ripresa',
      },
      { status: stato() },
    );
  }

  // Notifica admin via email + notification in-app (solo per gli alert "freschi")
  // Nessun indirizzo di ripiego inventato: 'admin@mycity.it' non e' una casella
  // che qualcuno legge, quindi gli allarmi partivano nel vuoto e sembrava che
  // tutto andasse bene. Se la variabile manca lo si dice nei log e si salta
  // l'invio: un allarme non recapitato deve essere visibile come tale.
  const adminEmail = process.env.SUPPORT_EMAIL?.trim() || null;
  if (!adminEmail) {
    // 22/8/2026 — UN ALLARME CHE NON ARRIVA E' UN FALLIMENTO, NON UN AVVISO.
    // Qui si scriveva nel log e si tirava dritto, rispondendo bene: ci sono
    // anomalie fresche, nessuno le riceve, e il giro si dichiara riuscito. Il
    // battito veniva scritto lo stesso, quindi nemmeno il freno anti-silenzio
    // se ne accorgeva. Adesso risponde con un errore: il guasto si vede.
    logger.error('[operational-alerts] SUPPORT_EMAIL non configurata: allarmi non recapitati', {
      anomalie: fresh.length,
    });
    return NextResponse.json(
      { ok: false, alerts: alerts.length, fresh: fresh.length, controlliSaltati, errore: 'SUPPORT_EMAIL non configurata: nessuno riceve gli allarmi' },
      { status: 500 },
    );
  }

  // R14-011 — Prima il turno, poi l'email: la manda solo chi l'ha preso. Se l'invio non va, il
  // turno si restituisce e il giro dopo la ritenta (come prima, quando l'attesa non si scriveva).
  const turnoEmail = await prendiIlTurno(admin, fresh.map((a) => a.key), cutoff);
  if (turnoEmail.errore) {
    logger.error('[operational-alerts] turno dell email non preso: si manda lo stesso', { motivo: turnoEmail.errore });
    problemi.push('turno dell email non preso');
  }
  const daMandare = fresh.filter((a) => turnoEmail.presi.has(a.key));
  if (daMandare.length === 0) {
    return NextResponse.json(
      {
        ok: stato() === 200,
        alerts: alerts.length,
        fresh: 0,
        controlliSaltati,
        ...(problemi.length ? { problemi } : {}),
        message: 'Email già presa da un altro giro partito insieme: niente doppioni',
      },
      { status: stato() },
    );
  }

  // 5/11/2026 — Nomi di negozi e fattorini li scrive la persona stessa: nell'HTML si filtrano.
  // E l'indirizzo del sito viene da env.appUrl(), come il resto della posta (non la variabile grezza).
  const sito = env.appUrl().replace(/\/$/, '');
  const body = `
    <h2>Alert operativi MyCity</h2>
    <p>Rilevate <strong>${daMandare.length}</strong> nuove anomalie:</p>
    <ul>
      ${daMandare.map((a) => `<li><strong>[${escapeHtml(a.type)}]</strong> ${escapeHtml(a.detail)}${a.url ? ` <a href="${escapeHtml(`${sito}${a.url}`)}">[apri]</a>` : ''}</li>`).join('\n')}
    </ul>
    <p style="color:#666;font-size:12px">Generato automaticamente dal cron operational-alerts.</p>
  `;

  if (adminEmail) {
    let esitoInvio: Awaited<ReturnType<typeof sendEmail>> | null = null;
    let erroreInvio: unknown = null;
    try {
      esitoInvio = await sendEmail({
        to: adminEmail,
        subject: `[MyCity Alert] ${daMandare.length} anomalie operative`,
        html: body,
        /**
         * 6/9/2026 — LO STESSO RAGIONAMENTO DI #33, VENTI RIGHE PIU' SU.
         *
         * Li' e' gia' scritto che «un allarme operativo non e' una promozione e
         * non si spegne con gli interruttori del marketing»: vale per l'avviso
         * dentro il sito. La email non lo diceva, e chi non dichiara niente
         * viene trattato come commerciale — quindi in fondo all'allarme delle
         * tre di notte arrivava «Annulla l'iscrizione con un clic», e un clic
         * distratto spegneva le promozioni di chi lo riceve.
         *
         * C'e' di peggio, ed e' il motivo per cui non e' solo una questione di
         * forma: se UNSUBSCRIBE_SECRET non e' impostata, `sendEmail` si RIFIUTA
         * di spedire un messaggio commerciale e torna «saltato». Non lancia,
         * quindi il `catch` qui sotto non se ne accorge e il giro dichiara di
         * essere andato bene. Gli allarmi operativi sparivano in silenzio,
         * proprio mentre il sito aveva qualcosa che non andava.
         */
        tipo: 'transazionale',
      });
    } catch (err) {
      erroreInvio = err;
    }
    /**
     * 27/10/2026 — IL CATCH QUI SOPRA NON SCATTAVA MAI.
     *
     * `sendEmail` non lancia: quando Resend rifiuta (dominio non verificato)
     * o la posta non e' configurata restituisce {ok:false}. Nessuno leggeva
     * l'esito, quindi il giro scriveva l'attesa di sei ore per allarmi mai
     * partiti e rispondeva ok:true. Adesso un allarme non recapitato fa
     * fallire il giro, e l'attesa NON si scrive: il giro dopo lo ritenta.
     */
    if (!esitoInvio || !esitoInvio.ok) {
      const motivo = erroreInvio instanceof Error
        ? erroreInvio.message
        : esitoInvio && 'reason' in esitoInvio
          ? esitoInvio.reason
          : esitoInvio && 'error' in esitoInvio
            ? String(esitoInvio.error)
            : String(erroreInvio ?? 'invio fallito');
      logger.error('[cron-alerts] email d\'allarme NON recapitata', { motivo, fresh: daMandare.length });
      // Il turno si restituisce: senza, l'allarme mai partito tacerebbe sei ore.
      const nonLiberato = await liberaIlTurno(admin, turnoEmail.scritti);
      if (nonLiberato) logger.error('[operational-alerts] turno dell email non restituito: tace fino a sei ore', { motivo: nonLiberato });
      return NextResponse.json(
        { ok: false, alerts: alerts.length, fresh: daMandare.length, errore: 'allarmi non recapitati', motivo },
        { status: 500 },
      );
    }
  }

  // Registra l'invio per il cooldown (upsert: aggiorna last_sent_at se esiste).
  // 5/11/2026 — Se non si scrive, al giro dopo (5 minuti) gli stessi allarmi ripartono: si dice.
  const esitoAttesa = await admin
    .from('operational_alert_log')
    .upsert(
      daMandare.map((a) => ({ alert_key: a.key, last_sent_at: new Date().toISOString() })),
      { onConflict: 'alert_key' },
    );
  if (esitoAttesa?.error) {
    logger.error('[operational-alerts] attesa di sei ore non registrata: gli allarmi ripartiranno', { motivo: esitoAttesa.error.message });
    problemi.push('attesa non registrata');
  }

  return NextResponse.json(
    {
      ok: stato() === 200,
      alerts: alerts.length,
      fresh: daMandare.length,
      controlliSaltati,
      ...(problemi.length ? { problemi } : {}),
      cancellazioniRinviate: sorveglianza.rinviate.length,
      details: daMandare,
    },
    { status: stato() },
  );
});

// I lavori periodici di Vercel bussano in GET, sempre — non c'è modo di
// chiedergli un POST. Questa rotta nasceva POST-e-basta, dai tempi del cron
// esterno: su Vercel avrebbe risposto «405 metodo non ammesso» a ogni giro, e
// il lavoro non sarebbe mai partito. Stesso identico handler, stesso controllo
// del segreto: cambia solo la porta da cui si entra. Il POST resta valido
// perché il cron esterno continua a girare finché non lo spegni.
export const GET = POST;

/**
 * La memoria della campanella sta nella stessa tabella dell'attesa email
 * (`operational_alert_log`: una chiave e l'ora dell'ultimo invio; la usa gia'
 * anche release-payouts con chiavi sue), con un prefisso che la tiene separata.
 * Due canali, due memorie: l'email non partita non deve far risuonare la
 * campanella, e la campanella suonata non deve fermare il ritento dell'email.
 */
function chiaveCampanella(chiave: string): string {
  return `CAMPANELLA|${chiave}`;
}

type ClientDiServizio = ReturnType<typeof getAdminSupabase>;

/**
 * R03-013 — LA MEMORIA DELL'ATTESA SI LEGGE A PEZZI. Con molti allarmi nuovi (ordini annullati, storni
 * falliti: fino a 100 chiavi per controllo) le chiavi, doppie per la campanella, finivano nell'indirizzo di
 * una sola lettura, circa 12 KB: se il server la rifiutava, la lettura cadeva e ogni allarme si rimandava a
 * ogni giro. Ora si legge a gruppi di `CHIAVI_PER_LETTURA`; un gruppo che cade si dice nell'errore, e gli
 * altri si leggono lo stesso.
 */
const CHIAVI_PER_LETTURA = 25;
async function leggiLeChiaviInviate(
  admin: ClientDiServizio,
  chiavi: string[],
  da: string,
): Promise<{ data: Array<{ alert_key: string }>; error: { message: string } | null }> {
  const righe: Array<{ alert_key: string }> = [];
  let errore: { message: string } | null = null;
  for (let i = 0; i < chiavi.length; i += CHIAVI_PER_LETTURA) {
    const gruppo = chiavi.slice(i, i + CHIAVI_PER_LETTURA);
    const { data, error } = await admin
      .from('operational_alert_log')
      .select('alert_key')
      .in('alert_key', [...gruppo, ...gruppo.map(chiaveCampanella)])
      .gte('last_sent_at', da);
    if (error) errore = errore ?? { message: error.message };
    else righe.push(...((data ?? []) as Array<{ alert_key: string }>));
  }
  return { data: righe, error: errore };
}

/**
 * R14-011 — IL TURNO SI PRENDE PRIMA DI SUONARE.
 *
 * L'attesa di sei ore funzionava a «leggi, poi suona, poi scrivi»: regge fra giri in fila, non
 * fra due giri partiti nello stesso istante (il calendario di Vercel e un cron esterno, o un giro
 * a mano durante quello del calendario). Tutti e due leggevano prima che l'altro scrivesse, e
 * l'amministratore riceveva due campanelle identiche a pochi millisecondi (e domani due email).
 *
 * Adesso la memoria si scrive anche PRIMA, e la prima scrittura la vince uno solo, grazie alla
 * chiave primaria di `operational_alert_log`:
 *  ① le chiavi scritte più di sei ore fa si rinfrescano solo se sono ancora vecchie: il secondo
 *    giro trova la riga già rinfrescata dal primo e non la prende;
 *  ② le chiavi mai scritte si inseriscono: il database rifiuta la seconda riga con la stessa
 *    chiave (23505), quindi il secondo giro non la prende.
 * Suona solo chi ha preso il turno. Se poi la campanella o l'email non partono, il turno si
 * restituisce (`liberaIlTurno`) e il giro dopo ci riprova. Dopo l'invio l'attesa si riscrive come
 * prima.
 *
 * Se il turno non si riesce a prendere (il database non risponde), si suona lo stesso e si dice:
 * meglio un doppione che un silenzio. `scritti` sono le chiavi scritte davvero da questo giro.
 */
async function prendiIlTurno(
  admin: ClientDiServizio,
  chiavi: string[],
  cutoff: string,
): Promise<{ presi: Set<string>; scritti: string[]; errore: string | null }> {
  const adesso = new Date().toISOString();
  const presi = new Set<string>();
  const nonPreso = (errore: string) => ({ presi: new Set(chiavi), scritti: [...presi], errore });
  if (chiavi.length === 0) return { presi, scritti: [], errore: null };
  const scadute = await admin
    .from('operational_alert_log')
    .update({ last_sent_at: adesso })
    .in('alert_key', chiavi)
    .lt('last_sent_at', cutoff)
    .select('alert_key');
  if (scadute.error) return nonPreso(scadute.error.message);
  for (const r of (scadute.data ?? []) as Array<{ alert_key: string }>) presi.add(r.alert_key);
  const nuove = chiavi.filter((k) => !presi.has(k));
  if (nuove.length > 0) {
    const tutte = await admin.from('operational_alert_log').insert(nuove.map((k) => ({ alert_key: k, last_sent_at: adesso })));
    if (!tutte.error) {
      for (const k of nuove) presi.add(k);
    } else if ((tutte.error as { code?: string }).code === '23505') {
      // Qualcuna l'ha già scritta un altro giro: una per una, per sapere quali sono rimaste.
      for (const k of nuove) {
        const una = await admin.from('operational_alert_log').insert({ alert_key: k, last_sent_at: adesso });
        if (!una.error) presi.add(k);
        else if ((una.error as { code?: string }).code !== '23505') return nonPreso(una.error.message);
      }
    } else return nonPreso(tutte.error.message);
  }
  return { presi, scritti: [...presi], errore: null };
}

/** Restituisce il turno preso (la campanella o l'email non sono partite): risponde il motivo, se non ci riesce. */
async function liberaIlTurno(admin: ClientDiServizio, chiavi: string[]): Promise<string | null> {
  if (chiavi.length === 0) return null;
  const { error } = await admin.from('operational_alert_log').delete().in('alert_key', chiavi);
  return error ? error.message : null;
}
