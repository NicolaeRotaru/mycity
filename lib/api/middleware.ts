import type { NextRequest, NextResponse } from 'next/server';
import { type User } from '@supabase/supabase-js';
import { creaClientAnonimo } from '@/lib/supabase/anonimo';
import { logger } from '@/lib/logger';
import { segretiCombaciano } from '@/lib/api/segreti';
import { ApiErrors } from './responses';
import { rateLimitAsync, getClientIp } from '@/lib/rate-limit';
import { purchaseBlockReason } from '@/lib/shopping-access';
import { arrivaDaUnAltroSito } from '@/lib/api/provenienza';
import { giroNonFatto } from '@/lib/cron/fermo-dei-lavori';
import { nomeDelGiroRiuscito } from '@/lib/cron-health';

// 22/8/2026 — spostata in lib/api/segreti.ts: i chiamanti sono due, e la
// rotta di stato — che aveva lo stesso bisogno — non potendola importare da
// qui si era riscritta il confronto con `===`.
const secretsMatch = segretiCombaciano;

/**
 * Middleware riusabili per API routes.
 *
 * Esperti consultati:
 * - Backend Engineer: "Auth boilerplate in 25 routes = -200 LOC. Helper aspetta
 *   solo (req, handler) e estrae bearer + auth + role check."
 * - Security Engineer: "Bearer token verification + role check + rate limit
 *   = 3 layer obbligatori per endpoint sensibili."
 */

/**
 * `approval_status` si legge solo dove serve (R30-024, vedi `rottaChiusaAlClienteSospeso`): per un
 * cliente e' il segno della sospensione, perche' `is_approved` nasce gia' falso.
 */
type Profile = { id: string; role: string; is_approved: boolean; approval_status?: string | null };

/**
 * 17/11/2026 (R30-024) — LE PORTE CHIUSE A UN CLIENTE SOSPESO.
 *
 * Comprare (contanti, carta, buoni regalo) e scrivere ai negozi in chat: sono le strade
 * con cui un cliente che abusa fa danno (ordini finti in contanti, messaggi molesti).
 * Restano aperte le altre: cancellare l'account, scaricare i propri dati, annullare un
 * ordine, recedere o chiedere un reso, scrivere all'assistenza. Sono diritti, e la
 * sospensione non li toglie. Solo i metodi che scrivono: leggere le proprie chat no.
 */
const ROTTE_CHIUSE_AL_CLIENTE_SOSPESO = [
  '/api/orders/cod',
  '/api/stripe/checkout',
  '/api/gift-cards/checkout',
  '/api/chat/conversations',
  '/api/chat/messages',
];

export function rottaChiusaAlClienteSospeso(percorso: string, metodo: string | undefined): boolean {
  const m = String(metodo ?? 'GET').toUpperCase();
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return false;
  return ROTTE_CHIUSE_AL_CLIENTE_SOSPESO.some((r) => percorso === r || percorso.startsWith(`${r}/`));
}

/**
 * 22/8/2026 — CHI ENTRA COL GETTONE POI PARLAVA AL DATABASE DA SCONOSCIUTO.
 *
 * L'autenticazione accetta due strade: il gettone nell'intestazione
 * `Authorization` (le chiamate del browser) e il cookie di sessione. Ma il
 * client che le rotte usano dopo — `getServerSupabase()` — legge SOLO i
 * cookie. Chi entrava col gettone risultava autenticato al controllo e poi,
 * nella query, era `auth.uid() = NULL`: per le regole per riga uno sconosciuto.
 *
 * Le rotte lo aggiravano usando il client amministrativo, che scavalca le
 * regole per riga del tutto. Funziona, e sposta tutta la difesa dentro il
 * codice della rotta: se una riga di `if` viene dimenticata, sotto non c'è
 * più niente.
 *
 * Adesso chi autentica restituisce anche il client giusto — quello che porta
 * l'identità di chi ha chiamato, comunque sia entrato. L'amministrativo resta
 * per quello che DEVE scavalcarle, e a quel punto è una scelta, non un ripiego.
 */
export type ClientDiChiChiama = ReturnType<typeof creaClientAnonimo>;
type Contesto = {
  user: User;
  profile: Profile;
  req: NextRequest;
  /** Il client che porta l'identità di chi ha chiamato: rispetta le regole per riga. */
  supaUtente: ClientDiChiChiama;
  /**
   * 30/8/2026 (R017) — I pezzi dell'indirizzo (`[id]`, `[slug]`), GIA' RISOLTI.
   *
   * In Next 15 arrivano come promessa, nel secondo argomento della rotta. Gli
   * involucri quel secondo argomento non lo prendevano nemmeno: la loro firma
   * era `(req)` e basta. Cosi' ognuna delle tredici rotte dinamiche si
   * riscriveva lo stesso adattatore a mano — una riga lunga, copiata tredici
   * volte, in cui bastava dimenticare l'`await` per passare `undefined` a una
   * query di cancellazione utente o di risoluzione contestazione.
   *
   * Su una rotta senza pezzi nell'indirizzo e' un elenco vuoto, mai `undefined`.
   */
  params: ParametriRotta;
};

/** I pezzi dell'indirizzo di una rotta dinamica, gia' risolti. */
export type ParametriRotta = Record<string, string | string[]>;

/** Il secondo argomento che Next passa a una rotta dinamica. */
export type ContestoRotta = { params: Promise<ParametriRotta> };

/**
 * 31/8/2026 (R017, seguito) — LA FIRMA CHE `next build` PRETENDE.
 *
 * Dichiarare il secondo argomento come `ctx?: ContestoRotta` faceva passare
 * `tsc --noEmit` e faceva FALLIRE `next build`: Next genera i suoi tipi per
 * ogni rotta e li confronta con quello che la rotta esporta, e li' il tipo
 * diventa `ContestoRotta | undefined` mentre lui pretende un contesto e basta
 * («Expected "RouteContext", got "undefined"»). Il difetto non si vedeva col
 * controllo dei tipi da solo: si vedeva solo costruendo davvero l'app.
 *
 * Due firme invece di una: quella che vede Next ha il contesto e lo pretende;
 * quella con la sola richiesta serve alle prove, che chiamano la rotta senza
 * pezzi nell'indirizzo. A tempo di esecuzione non cambia niente — il contesto
 * resta facoltativo e `risolviParametri` regge il caso in cui non arrivi.
 */
type RottaDiNext = {
  (req: NextRequest, ctx: ContestoRotta): Promise<NextResponse>;
  (req: NextRequest): Promise<NextResponse>;
};

/**
 * I parametri dell'indirizzo, risolti una volta sola e qui dentro.
 *
 * Non lancia mai: su una rotta statica Next non passa nessun secondo argomento,
 * e una rotta senza `[id]` non deve fallire per questo.
 */
async function risolviParametri(ctx?: ContestoRotta): Promise<ParametriRotta> {
  if (!ctx || !ctx.params) return {};
  try {
    return (await ctx.params) ?? {};
  } catch (e) {
    logger.error('[auth] parametri dell\'indirizzo non risolvibili', e);
    return {};
  }
}

type GenericHandler = (ctx: Contesto) => Promise<NextResponse>;

// 22/8/2026 — una fabbrica sola, condivisa con lib/supabase/auth-server.ts.
// Prima erano due copie con impostazioni diverse, e questa, quando le variabili
// mancavano, restituiva `null` invece di dire quale mancava.
function getSupabaseAuthClient() {
  try {
    return creaClientAnonimo();
  } catch (e) {
    logger.error('[auth] client anonimo non creabile: configurazione incompleta', e);
    return null;
  }
}

/**
 * 27/10/2026 (quarto giro, fase 2) — PRIMA CHI SEI, POI LA CHIAVE.
 *
 * Chi sei si decide senza la chiave di servizio: il gettone lo verifica il
 * client con la chiave pubblica, il cookie lo legge `getCurrentUser`. La chiave
 * serve solo dopo, per leggere il profilo; senza, qui si rispondeva 503 «Auth
 * non configurato». Per far uscire la strada a mano, le porte dei diritti
 * guardavano la chiave PRIMA dell'accesso: 503 anche a chi non aveva fatto
 * l'accesso, che invece deve ricevere 401 (le prove nel browser sul sito
 * costruito senza chiavi lo hanno visto). Una rotta che ha qualcosa da dire a
 * chi è entrato quando la chiave manca lo passa qui: si chiama solo DOPO aver
 * deciso chi sei, quindi chi non è entrato riceve sempre 401.
 */
export type SeMancaLaChiave = (chi: { user: User; req: NextRequest }, guasto: unknown) => NextResponse;
export type OpzioniAccesso = { seMancaLaChiave?: SeMancaLaChiave };

async function authenticate(req: NextRequest, ctx?: ContestoRotta, opzioni: OpzioniAccesso = {}): Promise<
  | { ok: true; user: User; profile: Profile; supaUtente: ClientDiChiChiama }
  | { ok: false; response: NextResponse }
> {
  // 27/8/2026 (R003 e R020) — IL FRENO ERA SU TRE PORTE SU SEI.
  //
  // Il 22 agosto era stato messo un freno per indirizzo di rete PRIMA di
  // autenticare, e la ragione sta scritta piu' sotto: chi bussa senza un
  // gettone valido costa comunque due chiamate di rete a testa, e diecimila
  // tentativi al minuto da un solo indirizzo sono ventimila chiamate pagate da
  // noi per respingere sempre la stessa persona.
  //
  // Ma era finito solo nei tre involucri col rate limit, non nei tre semplici —
  // che sono quelli usati dal doppio delle rotte (43 contro 22). Meta' delle
  // porte aveva la serratura, e non c'era modo di accorgersene.
  //
  // Adesso il freno sta QUI, che e' il punto per cui passano tutti e sei: un
  // involucro nuovo lo eredita senza che nessuno debba ricordarsene. La chiave
  // e' il percorso della richiesta, cosi' una raffica su una rotta non spegne
  // tutto il resto del sito.
  //
  // 6/9/2026 — i pezzi variabili dell'indirizzo arrivano da Next e servono al
  // nome del contatore: senza, `/api/admin/cms/aaa` e `/api/admin/cms/aab`
  // erano due contatori distinti. Risolverli non costa un giro di rete e non
  // lancia mai, quindi resta la prima cosa che si fa.
  const frenato = await frenoDiRete(req, chiaveDelFreno(percorsoDi(req), await risolviParametri(ctx)));
  if (frenato) return { ok: false, response: frenato };

  /**
   * 30/8/2026 (R022) — E QUESTA RICHIESTA, DA DOVE ARRIVA?
   *
   * Le rotte che scrivono si autenticano col cookie di sessione, e contro la
   * falsificazione da un altro sito non c'era nessuna difesa NOSTRA: passava
   * tutto per il `SameSite=Lax` che `@supabase/ssr` mette di suo sui cookie.
   * Una protezione ereditata, che il giorno in cui quel valore cambia — o in
   * cui qualcuno mette `sameSite: 'none'` per un incorporamento — sparisce su
   * tutte le rotte insieme e senza un segnale.
   *
   * Sta qui e non nelle singole rotte per lo stesso motivo del freno di rete:
   * e' il punto per cui passano tutte, e una rotta nuova lo eredita senza che
   * nessuno debba ricordarsene. Le regole stanno in `lib/api/provenienza.ts`.
   */
  if (arrivaDaUnAltroSito(req)) {
    logger.warn('[auth] richiesta che scrive rifiutata: arriva da un altro sito', {
      percorso: percorsoDi(req),
      origine: req.headers.get('origin') ?? 'assente',
      dichiarata: req.headers.get('sec-fetch-site') ?? 'assente',
    });
    return { ok: false, response: ApiErrors.forbidden('Richiesta non consentita da questa origine') };
  }

  // Tentativo 1: Bearer token nell'Authorization header (client fetch)
  const authHeader = req.headers.get('authorization');
  const bearer = authHeader?.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : null;

  let user: User | null = null;
  let supaUtente: ClientDiChiChiama | null = null;

  if (bearer) {
    const supa = getSupabaseAuthClient();
    if (!supa) return { ok: false, response: ApiErrors.unavailable('Auth non configurato') };
    const { data, error } = await supa.auth.getUser(bearer);
    if (!error && data?.user) {
      user = data.user;
      // Il client per le query dopo: porta il gettone, quindi per il database
      // è la persona che ha chiamato e non uno sconosciuto.
      try {
        supaUtente = creaClientAnonimo({ gettone: bearer });
      } catch (e) {
        logger.error('[auth] client per l utente non creabile', e);
        return { ok: false, response: ApiErrors.unavailable('Auth non configurato') };
      }
    }
  } else {
    // Tentativo 2: cookie session (server-side)
    try {
      const { getCurrentUser, getServerSupabase } = await import('@/lib/supabase/server');
      user = await getCurrentUser();
      // Col cookie il client giusto è quello che legge i cookie: porta già la
      // sessione, quindi le regole per riga vedono la persona.
      if (user) supaUtente = (await getServerSupabase()) as unknown as ClientDiChiChiama;
    } catch (e) {
      // 22/8/2026 — questo catch inghiottiva tutto e faceva uscire 401 «devi
      // accedere» anche quando il problema era nostro. Un guasto di
      // configurazione non è una sessione mancante: chi legge 401 riprova ad
      // accedere all'infinito, chi legge 503 sa che deve guardare il server.
      if (e instanceof Error && e.name === 'AuthNonDisponibile') {
        return { ok: false, response: ApiErrors.unavailable('Auth non configurato') };
      }
      logger.error('[auth] modulo server non caricabile', e);
      return { ok: false, response: ApiErrors.unavailable('Auth non configurato') };
    }
  }

  if (!user || !supaUtente) return { ok: false, response: ApiErrors.unauthorized() };

  // Fetch profile via service-role (admin), NON via client anon. Il client anon
  // non porta la sessione utente: con auth.uid()=NULL le policy RLS di `profiles`
  // non espongono la riga di un buyer/rider ordinario (solo i seller approvati
  // sono pubblici), quindi ogni route withAuth* risponderebbe 403 "Profilo non
  // trovato". L'admin bypassa RLS in modo sicuro (server-only). Vedi audit 🔴-1.
  let profile: Profile | null = null;
  try {
    const { getAdminSupabase } = await import('@/lib/supabase/server');
    let admin;
    try {
      admin = getAdminSupabase();
    } catch (e) {
      // Chi sei è già deciso, qui sopra e senza la chiave: manca solo lei.
      if (!opzioni.seMancaLaChiave) throw e;
      // S10 (5/11/2026) — Il limite per persona della rotta (3 cancellazioni
      // all'ora, 3 esportazioni al giorno) stava dopo questo ritorno: senza
      // chiave non scattava mai, e ogni richiesta scriveva una riga d'errore.
      const freno = opzioni as Partial<AuthRateLimitOpts>;
      if (freno.name && freno.max && freno.windowMs) {
        const rl = await rateLimitAsync({ key: `${freno.name}:${user.id}`, max: freno.max, windowMs: freno.windowMs });
        if (!rl.allowed) return { ok: false, response: ApiErrors.rateLimited(rl.retryAfterSec) };
      }
      return { ok: false, response: opzioni.seMancaLaChiave({ user, req }, e) };
    }
    const { data, error } = await admin
      .from('profiles')
      .select('id, role, is_approved')
      .eq('id', user.id)
      .single();
    // S10 (5/11/2026) — supabase-js non lancia: con il database giu' o la
    // chiave revocata `data` e' null, e prima si rispondeva 403 «Profilo non
    // trovato». Solo «nessuna riga» (PGRST116) vuol dire profilo assente.
    if (error && error.code !== 'PGRST116') {
      return { ok: false, response: ApiErrors.unavailable('Servizio temporaneamente non disponibile. Riprova fra poco.') };
    }
    profile = (data as Profile | null) ?? null;
    // 17/11/2026 (R30-024) — Il cliente sospeso: sulle porte chiuse si legge anche il suo stato.
    // Una lettura a parte, e solo li', perche' le altre rotte non ne hanno bisogno.
    if (profile?.role === 'buyer' && rottaChiusaAlClienteSospeso(percorsoDi(req), req.method)) {
      const { data: stato, error: eStato } = await admin
        .from('profiles')
        .select('approval_status')
        .eq('id', user.id)
        .single();
      if (eStato && eStato.code !== 'PGRST116') {
        return { ok: false, response: ApiErrors.unavailable('Servizio temporaneamente non disponibile. Riprova fra poco.') };
      }
      profile = { ...profile, approval_status: (stato as { approval_status?: string | null } | null)?.approval_status ?? null };
    }
  } catch {
    return { ok: false, response: ApiErrors.unavailable('Auth non configurato') };
  }
  if (!profile) return { ok: false, response: ApiErrors.forbidden('Profilo non trovato') };
  if (profile.role === 'buyer' && profile.approval_status === 'suspended' && rottaChiusaAlClienteSospeso(percorsoDi(req), req.method)) {
    return { ok: false, response: ApiErrors.forbidden(purchaseBlockReason(profile.role, profile.approval_status) ?? 'Il tuo account è sospeso.') };
  }

  return { ok: true, user, profile, supaUtente };
}

/** Blocco acquisto per ruolo (admin, rider, …). Null = può acquistare. */
export function assertCanPurchase(profile: Profile): NextResponse | null {
  const reason = purchaseBlockReason(profile.role, profile.approval_status);
  return reason ? ApiErrors.forbidden(reason) : null;
}

/**
 * Wrapper: richiede auth (qualsiasi role).
 *   export const POST = withAuth(async ({ user, profile }) => {...});
 */
export function withAuth(handler: GenericHandler, opzioni: OpzioniAccesso = {}) {
  return (async (req: NextRequest, ctx?: ContestoRotta): Promise<NextResponse> => {
    const auth = await authenticate(req, ctx, opzioni);
    if (!auth.ok) return auth.response;
    return handler({
      user: auth.user, profile: auth.profile, req, supaUtente: auth.supaUtente,
      params: await risolviParametri(ctx),
    });
  }) as RottaDiNext;
}

/**
 * Wrapper: richiede auth + rate limit per-user.
 *
 * Esempio:
 *   export const POST = withAuthRateLimit(
 *     { name: 'returns-create', max: 10, windowMs: 60_000 },
 *     async ({ user }) => {...}
 *   );
 *
 * Il rate limit usa user.id come chiave (piu' robusto di IP per utenti
 * autenticati: condivisione IP in NAT/CGNAT non penalizza). Risponde 429
 * con Retry-After se superato.
 */
export type AuthRateLimitOpts = {
  name: string;
  max: number;
  windowMs: number;
  /** Cosa dire a chi HA fatto l'accesso quando manca la chiave di servizio (vedi `SeMancaLaChiave`). */
  seMancaLaChiave?: SeMancaLaChiave;
};


/**
 * 22/8/2026 — IL FRENO SCATTAVA DOPO L'AUTENTICAZIONE, NON PRIMA.
 *
 * Il freno per utente è quello giusto per chi ha un account: due persone
 * dietro lo stesso indirizzo di rete — un ufficio, la rete di un operatore
 * mobile — non si penalizzano a vicenda.
 *
 * Ma stava DOPO `authenticate()`, che per ogni richiesta fa una chiamata al
 * servizio di autenticazione e una lettura del profilo. Chi bussa senza un
 * gettone valido non arrivava mai al freno: veniva respinto dopo, e ogni
 * tentativo era comunque costato due chiamate. Diecimila tentativi al minuto
 * da un solo indirizzo erano ventimila chiamate, tutte pagate da noi, per
 * respingere sempre la stessa persona.
 *
 * Adesso ci sono due soglie. Una larga per indirizzo di rete, PRIMA di
 * autenticare — abbastanza alta che nessun uso normale la tocchi, abbastanza
 * bassa che una raffica si fermi subito. E quella per utente, dopo, che resta
 * la difesa vera contro l'abuso di chi un account ce l'ha.
 */
const TETTO_PER_RETE = 300;
const FINESTRA_RETE_MS = 60_000;

/**
 * IL NOME DEL CONTATORE NON PUO' CONTENERE L'IDENTIFICATIVO DELLA RISORSA.
 *
 * Il freno per indirizzo usa come chiave il percorso della richiesta. Ma su una
 * rotta dinamica il percorso cambia a ogni risorsa: `/api/orders/1`,
 * `/api/orders/2`, `/api/orders/3`… sarebbero tre contatori diversi, ognuno con
 * il suo budget pieno. Chi vuole bussare tanto non deve fare altro che cambiare
 * il numero in fondo, e il freno non scatta mai.
 *
 * I pezzi che sono identificativi — numeri, UUID, stringhe esadecimali lunghe —
 * diventano `:id`, cosi' la chiave e' la ROTTA e non la singola risorsa.
 *
 * 6/9/2026 — MA UN IDENTIFICATIVO CHE E' UNA PAROLA NON SI RICONOSCE A OCCHIO.
 *
 * Riconoscere le FORME degli identificativi copre i numeri e gli UUID, non le
 * rotte il cui pezzo variabile e' una parola: le pagine modificabili stanno su
 * `/api/admin/cms/<parola>`, e nessuno dei tre schemi la prendeva. Ogni parola
 * diversa era un contatore nuovo col budget pieno — `…/aaa`, `…/aab`, `…/aac` —
 * e il freno non scattava mai. Ogni tentativo con un gettone finto ci costa
 * comunque una chiamata al servizio di accesso: e' proprio la spesa che il
 * freno esisteva per evitare.
 *
 * La cura non e' aggiungere un quarto schema, che sarebbe di nuovo indovinare:
 * e' CHIEDERLO A NEXT. Next ha gia' scelto la rotta e sa quali pezzi erano
 * `[id]` o `[slug]`; quei valori arrivano nel secondo argomento della rotta e
 * `authenticate()` glieli passa. Un pezzo del percorso che vale quanto un
 * parametro dinamico e' un identificativo, comunque sia fatto — e vale per
 * tutte le rotte dinamiche di domani, non solo per quelle che sembrano numeri.
 *
 * Chiamata con il solo percorso, la funzione si comporta esattamente come prima.
 */
/**
 * Il percorso della richiesta, senza mai lanciare.
 *
 * Questo valore serve solo a dare un nome a un contatore: se non si riesce a
 * ricavarlo, la risposta giusta e' un nome generico — non un'eccezione che fa
 * cadere l'autenticazione di tutte le rotte. `new URL(undefined)` lancia, e
 * `authenticate()` e' la strada per cui passano sessantacinque rotte.
 */
function percorsoDi(req: NextRequest): string {
  try {
    return req.nextUrl?.pathname || new URL(req.url).pathname;
  } catch {
    return '';
  }
}

export function chiaveDelFreno(percorso: string, pezziDinamici: ParametriRotta = {}): string {
  if (!percorso) return 'sconosciuto';
  // I valori che Next ha riconosciuto come pezzi variabili dell'indirizzo. Nel
  // percorso possono arrivare codificati (`citt%C3%A0`), nei parametri no: si
  // confrontano tutte e due le forme.
  const variabili = new Set<string>();
  for (const valore of Object.values(pezziDinamici)) {
    for (const v of Array.isArray(valore) ? valore : [valore]) {
      if (typeof v === 'string' && v) variabili.add(v);
    }
  }
  const decodifica = (pezzo: string) => {
    try {
      return decodeURIComponent(pezzo);
    } catch {
      return pezzo;
    }
  };
  return percorso
    .split('/')
    .map((pezzo) => {
      if (!pezzo) return pezzo;
      if (variabili.size > 0 && (variabili.has(pezzo) || variabili.has(decodifica(pezzo)))) return ':id';
      if (/^\d+$/.test(pezzo)) return ':id';
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(pezzo)) return ':id';
      if (/^[0-9a-f]{16,}$/i.test(pezzo)) return ':id';
      return pezzo;
    })
    .join('/');
}

async function frenoDiRete(req: NextRequest, nome: string): Promise<NextResponse | null> {
  const rl = await rateLimitAsync({
    key: `rete:${nome}:${getClientIp(req)}`,
    max: TETTO_PER_RETE,
    windowMs: FINESTRA_RETE_MS,
  });
  return rl.allowed ? null : ApiErrors.rateLimited(rl.retryAfterSec);
}

export function withAuthRateLimit(opts: AuthRateLimitOpts, handler: GenericHandler) {
  return (async (req: NextRequest, ctx?: ContestoRotta): Promise<NextResponse> => {
    // Il freno per indirizzo adesso vive dentro `authenticate()`: valeva per
    // tre involucri su sei, e li' invece lo prendono tutti. Qui restava una
    // seconda chiamata con una chiave diversa, cioe' due giri di rete per la
    // stessa difesa.
    const auth = await authenticate(req, ctx, opts);
    if (!auth.ok) return auth.response;
    const rl = await rateLimitAsync({ key: `${opts.name}:${auth.user.id}`, max: opts.max, windowMs: opts.windowMs });
    if (!rl.allowed) return ApiErrors.rateLimited(rl.retryAfterSec);
    return handler({
      user: auth.user, profile: auth.profile, req, supaUtente: auth.supaUtente,
      params: await risolviParametri(ctx),
    });
  }) as RottaDiNext;
}

/**
 * Wrapper: richiede auth + role 'seller' approvato (o admin).
 */
export function withSellerAuth(handler: GenericHandler) {
  return (async (req: NextRequest, ctx?: ContestoRotta): Promise<NextResponse> => {
    const auth = await authenticate(req, ctx);
    if (!auth.ok) return auth.response;
    const { profile } = auth;
    if (profile.role !== 'admin' && (profile.role !== 'seller' || !profile.is_approved)) {
      // 24/11/2026 (modalità demo) — Il negozio in verifica prepara i prodotti, ma gli strumenti in più
      // (intelligenza artificiale, importazione da link, foto lette in automatico) si attivano con
      // l'approvazione: lo si dice in chiaro invece di un «vietato».
      return ApiErrors.forbidden(profile.role === 'seller'
        ? 'Questa funzione si attiva quando il tuo negozio è approvato. Intanto puoi scrivere i prodotti a mano o caricarli da file.'
        : 'Solo seller approvati o admin');
    }
    return handler({
      user: auth.user, profile: auth.profile, req, supaUtente: auth.supaUtente,
      params: await risolviParametri(ctx),
    });
  }) as RottaDiNext;
}

/**
 * Wrapper: richiede auth + role 'seller' approvato (o admin) + rate limit.
 */
export function withSellerAuthRateLimit(opts: AuthRateLimitOpts, handler: GenericHandler) {
  return (async (req: NextRequest, ctx?: ContestoRotta): Promise<NextResponse> => {
    // Il freno per indirizzo adesso vive dentro `authenticate()`: valeva per
    // tre involucri su sei, e li' invece lo prendono tutti. Qui restava una
    // seconda chiamata con una chiave diversa, cioe' due giri di rete per la
    // stessa difesa.
    const auth = await authenticate(req, ctx);
    if (!auth.ok) return auth.response;
    const { profile } = auth;
    if (profile.role !== 'admin' && (profile.role !== 'seller' || !profile.is_approved)) {
      // 24/11/2026 (modalità demo) — Il negozio in verifica prepara i prodotti, ma gli strumenti in più
      // (intelligenza artificiale, importazione da link, foto lette in automatico) si attivano con
      // l'approvazione: lo si dice in chiaro invece di un «vietato».
      return ApiErrors.forbidden(profile.role === 'seller'
        ? 'Questa funzione si attiva quando il tuo negozio è approvato. Intanto puoi scrivere i prodotti a mano o caricarli da file.'
        : 'Solo seller approvati o admin');
    }
    const rl = await rateLimitAsync({ key: `${opts.name}:${auth.user.id}`, max: opts.max, windowMs: opts.windowMs });
    if (!rl.allowed) return ApiErrors.rateLimited(rl.retryAfterSec);
    return handler({
      user: auth.user, profile: auth.profile, req, supaUtente: auth.supaUtente,
      params: await risolviParametri(ctx),
    });
  }) as RottaDiNext;
}

/** Il venditore entra se è approvato, o se è «in attesa» con la richiesta mandata (stato scritto solo dal server). */
async function venditoreAncheInAttesa(
  auth: { user: User; profile: Profile },
): Promise<'si' | 'no' | 'guasto'> {
  const { profile } = auth;
  if (profile.role === 'admin' || (profile.role === 'seller' && profile.is_approved)) return 'si';
  if (profile.role !== 'seller') return 'no';
  const { getAdminSupabase } = await import('@/lib/supabase/server');
  const { data, error } = await getAdminSupabase()
    .from('profiles')
    .select('approval_status, approval_requested_at')
    .eq('id', auth.user.id)
    .single();
  if (error && error.code !== 'PGRST116') return 'guasto';
  // «In attesa» vuol dire una richiesta mandata davvero, come chiede il layout. I due campi li scrive
  // solo il server (guardia dei profili, migrazione 709): il negozio non può fingersi in attesa.
  const riga = data as { approval_status?: string | null; approval_requested_at?: string | null } | null;
  return riga?.approval_status === 'pending' && !!riga?.approval_requested_at ? 'si' : 'no';
}

/**
 * 24/11/2026 — MODALITÀ DEMO: IL NEGOZIO IN REVISIONE VEDE IL PREVENTIVO E PREPARA I PRODOTTI.
 *
 * Come `withSellerAuth` / `withSellerAuthRateLimit`, ma lascia passare anche il venditore non ancora
 * approvato la cui richiesta è «in attesa»: vede il suo preventivo e paga l'abbonamento (per esempio
 * Ora del Gusto dopo aver accettato dal link), e prepara i suoi prodotti (Nicola, 24/11: «Sì, li
 * prepara subito»), che restano invisibili finché il negozio non è in vetrina. Rifiutati e sospesi
 * restano fuori. Si usa SOLO sulle rotte del preventivo e dei prodotti del negozio.
 */
export function withSellerAnchePending(handler: GenericHandler) {
  return (async (req: NextRequest, ctx?: ContestoRotta): Promise<NextResponse> => {
    const auth = await authenticate(req, ctx);
    if (!auth.ok) return auth.response;
    const esito = await venditoreAncheInAttesa(auth);
    if (esito === 'guasto') return ApiErrors.unavailable('Servizio temporaneamente non disponibile. Riprova fra poco.');
    if (esito === 'no') return ApiErrors.forbidden('Solo seller approvati, in attesa di approvazione, o admin');
    return handler({
      user: auth.user, profile: auth.profile, req, supaUtente: auth.supaUtente,
      params: await risolviParametri(ctx),
    });
  }) as RottaDiNext;
}

export function withSellerAnchePendingRateLimit(opts: AuthRateLimitOpts, handler: GenericHandler) {
  return (async (req: NextRequest, ctx?: ContestoRotta): Promise<NextResponse> => {
    const auth = await authenticate(req, ctx);
    if (!auth.ok) return auth.response;
    const esito = await venditoreAncheInAttesa(auth);
    if (esito === 'guasto') return ApiErrors.unavailable('Servizio temporaneamente non disponibile. Riprova fra poco.');
    if (esito === 'no') return ApiErrors.forbidden('Solo seller approvati, in attesa di approvazione, o admin');
    const rl = await rateLimitAsync({ key: `${opts.name}:${auth.user.id}`, max: opts.max, windowMs: opts.windowMs });
    if (!rl.allowed) return ApiErrors.rateLimited(rl.retryAfterSec);
    return handler({
      user: auth.user, profile: auth.profile, req, supaUtente: auth.supaUtente,
      params: await risolviParametri(ctx),
    });
  }) as RottaDiNext;
}

/**
 * Wrapper: richiede auth + role 'admin'.
 */
export function withAdminAuth(handler: GenericHandler) {
  return (async (req: NextRequest, ctx?: ContestoRotta): Promise<NextResponse> => {
    const auth = await authenticate(req, ctx);
    if (!auth.ok) return auth.response;
    if (auth.profile.role !== 'admin') return ApiErrors.forbidden('Solo admin');
    return handler({
      user: auth.user, profile: auth.profile, req, supaUtente: auth.supaUtente,
      params: await risolviParametri(ctx),
    });
  }) as RottaDiNext;
}

/**
 * Wrapper: richiede auth + role 'admin' + rate limit per-user.
 */
export function withAdminAuthRateLimit(opts: AuthRateLimitOpts, handler: GenericHandler) {
  return (async (req: NextRequest, ctx?: ContestoRotta): Promise<NextResponse> => {
    // Il freno per indirizzo adesso vive dentro `authenticate()`: valeva per
    // tre involucri su sei, e li' invece lo prendono tutti. Qui restava una
    // seconda chiamata con una chiave diversa, cioe' due giri di rete per la
    // stessa difesa.
    const auth = await authenticate(req, ctx);
    if (!auth.ok) return auth.response;
    if (auth.profile.role !== 'admin') return ApiErrors.forbidden('Solo admin');
    const rl = await rateLimitAsync({ key: `${opts.name}:${auth.user.id}`, max: opts.max, windowMs: opts.windowMs });
    if (!rl.allowed) return ApiErrors.rateLimited(rl.retryAfterSec);
    return handler({
      user: auth.user, profile: auth.profile, req, supaUtente: auth.supaUtente,
      params: await risolviParametri(ctx),
    });
  }) as RottaDiNext;
}

/**
 * Heartbeat best-effort del cron (audit 🟠-25): registra l'ultima esecuzione in
 * cron_heartbeats, così operational-alerts può accorgersi se un cron SMETTE di
 * girare (dead-man's switch). Trasparente per tutti i cron (passano da qui).
 * Tutto in try/catch fire-and-forget: non deve MAI far fallire il cron.
 */
function nomeDelLavoro(req: NextRequest): string | null {
  try {
    return new URL(req.url).pathname.split('/').filter(Boolean).pop() ?? null;
  } catch {
    return null;
  }
}

async function recordCronHeartbeat(req: NextRequest, riuscito: boolean): Promise<void> {
  try {
    const name = nomeDelLavoro(req);
    if (!name) return;
    const { getAdminSupabase } = await import('@/lib/supabase/server');
    const adesso = new Date().toISOString();
    const tabella = getAdminSupabase().from('cron_heartbeats');
    // R01-010 (12/11/2026) — supabase-js NON lancia: una scrittura rifiutata (tabella, permessi,
    // database giu') torna come `{ error }`, e qui nessuno la leggeva. Il battito spariva senza una
    // riga, e l'allarme «lavoro fermo» che seguiva aveva la diagnosi sbagliata.
    //
    // 28/11/2026 (onda 3, R06-006) — IL GIRO RIUSCITO HA LA SUA RIGA. Il battito dice «sono passato»;
    // la riga `<lavoro>:riuscito` (lib/cron-health.ts, `nomeDelGiroRiuscito`) dice «e' andato bene», ed
    // e' scritta solo con una risposta sotto 400. Sulla stessa tabella, senza colonne nuove: una
    // migrazione per una data in piu' non serviva. Su un giro in errore la riga si crea soltanto se
    // manca (ON CONFLICT DO NOTHING): e' il «da quando lo guardo», cosi' un lavoro che fallisce gia'
    // dal giorno del rilascio suona lo stesso dopo la sua soglia, invece di restare senza confronto.
    const { error } = await tabella.upsert({ name, last_run_at: adesso }, { onConflict: 'name' });
    const { error: errRiuscito } = await getAdminSupabase()
      .from('cron_heartbeats')
      .upsert(
        { name: nomeDelGiroRiuscito(name), last_run_at: adesso },
        riuscito ? { onConflict: 'name' } : { onConflict: 'name', ignoreDuplicates: true },
      );
    if (errRiuscito) {
      logger.warn('[cron] riga del giro riuscito non registrata: il sorvegliante non vede se il lavoro riesce', {
        lavoro: name, riuscito, message: errRiuscito.message,
      });
    }
    if (error) {
      logger.warn('[cron] battito non registrato: il sorvegliante lo vedra come fermo, ma il lavoro e\' partito', {
        lavoro: name,
        message: error.message,
      });
    }
  } catch (e) {
    // Il battito non deve MAI far fallire il lavoro: il lavoro e' andato, e
    // questa e' solo la sua ricevuta. Ma non deve nemmeno sparire in silenzio —
    // un sensore che muore muto e' peggio di un sensore che non c'e', perche'
    // il sorvegliante annuncera' che il lavoro e' fermo mentre gira benissimo.
    logger.warn('[cron] battito non registrato: il sorvegliante lo vedra come fermo', {
      message: e instanceof Error ? e.message : 'errore',
    });
  }
}

/**
 * Wrapper: richiede CRON_SECRET nell'header Authorization.
 * Per endpoint chiamati da cron esterni (cron-job.org, Vercel cron).
 */
export function withCronAuth(handler: (req: NextRequest) => Promise<NextResponse>) {
  return async (req: NextRequest): Promise<NextResponse> => {
    // R23-009 (13/11/2026) — Su Vercel un segreto incollato porta spesso un «a capo» in fondo.
    // Il gettone che arriva si ripulisce (`.trim()` qui sotto), il segreto atteso no: i due non
    // combaciavano mai, e anche il primo giro a mano rispondeva «non autorizzato». Si ripuliscono
    // tutti e due allo stesso modo; un segreto fatto solo di spazi vale come assente.
    const expected = process.env.CRON_SECRET?.trim();
    // S10 (5/11/2026) — Per sette settimane i lavori non sono partiti e il
    // registro taceva: queste due uscite stanno PRIMA della riga d'errore e del
    // battito. Adesso lasciano la loro riga (mai il segreto).
    if (!expected) {
      logger.error('[cron] rifiutato: CRON_SECRET assente', { lavoro: nomeDelLavoro(req) });
      return ApiErrors.unavailable('CRON_SECRET non configurato');
    }
    const authHeader = req.headers.get('authorization');
    const bearer = authHeader?.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : null;
    if (!secretsMatch(bearer, expected)) {
      // warn, non error: chiunque puo' bussare a /api/cron con un segreto a caso.
      logger.warn('[cron] rifiutato: segreto diverso', { lavoro: nomeDelLavoro(req), conIntestazione: !!authHeader });
      return ApiErrors.unauthorized();
    }

    // 5/11/2026 — Una chiave mancante (p.es. SUPABASE_SERVICE_ROLE_KEY) lancia
    // dentro getAdminSupabase(): sei lavori la chiamavano fuori da ogni try e
    // finivano in un errore non gestito. Qui si dice cosa manca, con un 503.
    let risposta: NextResponse;
    try {
      risposta = await handler(req);
    } catch (e) {
      if (e instanceof Error && /non configurat/i.test(e.message)) {
        logger.error('[cron] lavoro non configurato', { lavoro: nomeDelLavoro(req), message: e.message });
        return ApiErrors.unavailable(e.message);
      }
      throw e;
    }

    // 8/9/2026 — IL BATTITO DICE «SONO PASSATO DI QUI», NON «È ANDATO TUTTO BENE».
    //
    // Qui il battito si scriveva solo `if (risposta.status < 400)`. Sembra
    // prudente e invece disarma l'unico sensore che questa tabella sa dare.
    //
    // Il caso vero, misurato su `process-deletions`: un fattorino se ne va
    // senza versare i contanti, dal 31esimo giorno la notte finisce 500 SEMPRE.
    // Passate 26 ore il battito e' vecchio e il sorvegliante annuncia «Cron
    // process-deletions fermo (soglia 1560): scheduler o deploy down?» — mentre
    // il lavoro parte puntuale ogni notte. Chi viene svegliato guarda Vercel
    // per mezz'ora prima di aprire i log. E da quel momento il battito resta
    // pinnato su «fermo» PER SEMPRE: il giorno in cui il lavoro si ferma
    // DAVVERO, il segnale e' identico a quello di ieri. Il dead-man's switch
    // non puo' piu' scattare.
    //
    // Un canale solo — il codice di stato HTTP — portava due messaggi diversi:
    // «questo giro non e' avvenuto» e «questo giro ha trovato un problema».
    // Adesso ognuno ha il suo:
    //  · «non e' avvenuto»          -> il battito manca (questa riga).
    //  · «ha trovato un problema»   -> il 500 nel pannello dei lavori, la
    //    notifica agli amministratori che la rotta scrive da se' (`sveglia()`),
    //    la riga di errore qui sotto che arriva a Sentry, e il controllo sullo
    //    STATO in operational-alerts — l'unica forma che regge anche quando il
    //    lavoro non parte affatto.
    //
    // Cosa NON era coperto: un cron che gira e fallisce ogni notte senza
    // svegliare nessuno restava visibile solo nei log.
    // 28/11/2026 (onda 3, R06-006) — Adesso e' coperto: il giro riuscito scrive
    // anche la riga `<lavoro>:riuscito` (vedi `recordCronHeartbeat`), e il
    // sorvegliante suona CRON_IN_ERRORE quando un lavoro passa ma non riesce da
    // oltre la sua soglia (`lavoriInErrore`, lib/cron-health.ts).
    if (risposta.status >= 400) {
      logger.error('[cron] il lavoro e passato ma ha risposto con un errore', {
        lavoro: nomeDelLavoro(req), status: risposta.status,
      });
    }

    // 31/10/2026 — UN GIRO CHE NON E' AVVENUTO NON LASCIA IL BATTITO.
    //
    // Con il fermo dei lavori acceso (lib/cron/fermo-dei-lavori.ts) la rotta
    // risponde 200 senza fare niente, e lo stesso il conto senza cancellare di
    // process-deletions. Scrivere il battito vorrebbe dire far vedere al
    // semaforo un lavoro vivo mentre e' fermo, e toccare il database proprio
    // nella chiamata che non lo deve toccare. Lo dice la rotta stessa, con
    // un'intestazione: il battito segue quello che il lavoro ha fatto davvero.
    if (giroNonFatto(risposta)) return risposta;

    // 27/8/2026 (R181) — IL BATTITO SI ASPETTA, NON SI SPARA.
    //
    // Qui c'era `void recordCronHeartbeat(req)`: lanciato e non atteso. Su
    // Vercel la funzione puo' essere spenta appena ha risposto, quindi quella
    // scrittura poteva morire a meta' o non partire affatto. E il modo in cui
    // falliva era il peggiore per un sensore: il lavoro girava benissimo, il
    // battito non arrivava, e il sorvegliante annunciava che il lavoro era
    // fermo. Allarmi falsi, finche' nessuno li guarda piu'.
    //
    // Aspettarlo costa pochi millisecondi, su un lavoro periodico dove il
    // tempo di risposta non lo guarda nessuno. Gli errori restano innocui:
    // `recordCronHeartbeat` non rilancia, si limita a lamentarsi.
    await recordCronHeartbeat(req, risposta.status < 400); // dead-man's switch (🟠-25)
    return risposta;
  };
}

/**
 * Wrapper: richiede x-internal-secret per endpoint server-to-server (trigger DB,
 * cron interni, edge functions). Non esporre mai a client browser.
 *
 * Usa un segreto DEDICATO `INTERNAL_API_SECRET`, rotabile per conto suo.
 *
 * 020 — Prima, se quel segreto mancava, si ripiegava su `SUPABASE_SERVICE_ROLE_KEY`:
 * la chiave che scavalca ogni regola del database diventava anche la password di
 * una rotta HTTP. Chi la indovinava o la vedeva passare non entrava in una rotta:
 * entrava dappertutto. E un ripiego silenzioso non si accorge nessuno che c'è.
 * Ora, senza segreto dedicato, la rotta risponde 503: non funziona finché non è
 * configurata, che è esattamente il comportamento che si vuole.
 */
export function withInternalAuth(handler: (req: NextRequest) => Promise<NextResponse>) {
  return async (req: NextRequest): Promise<NextResponse> => {
    // R23-009 correzione (14/11/2026) — Lo stesso «a capo» di CRON_SECRET: un segreto incollato su
    // Vercel con l'invio in fondo non combaciava mai con l'intestazione (che arriva già ripulita), e
    // /api/stripe/payout rispondeva 403 per sempre anche a chi aveva diritto. Si ripulisce come in
    // withCronAuth; un segreto fatto solo di spazi vale come assente (503), mai come porta aperta.
    const expected = process.env.INTERNAL_API_SECRET?.trim();
    if (!expected) {
      return ApiErrors.unavailable('INTERNAL_API_SECRET non configurato');
    }
    const provided = req.headers.get('x-internal-secret');
    if (!secretsMatch(provided, expected)) {
      return ApiErrors.forbidden();
    }
    return handler(req);
  };
}
