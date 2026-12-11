import { NextResponse } from 'next/server';
import { getAdminSupabase } from '@/lib/supabase/server';
import { rateLimitAsync, getClientIp } from '@/lib/rate-limit';
import { segretiCombaciano, gettoneBearer } from '@/lib/api/segreti';
import {
  esitoBattiti,
  battitiNonLetti,
  SOGLIE_VISTE_DA_FUORI,
  type CronHeartbeat,
  type EsitoBattiti,
} from '@/lib/cron-health';
import { misuraVariabili, esitoVariabili, valorePresente } from '@/lib/health-env';
import { controllaTrasformazioneFoto } from '@/lib/image-url';

/** Il tetto di tempo di ogni lettura del database: una tabella che si blocca non deve tenere appesa la rotta. */
const TETTO_LETTURA_MS = 3000;
class TettoScaduto extends Error {}
async function conTetto<T>(promessa: PromiseLike<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve(promessa),
      new Promise<never>((_, no) => { timer = setTimeout(() => no(new TettoScaduto(`nessuna risposta entro ${ms}ms`)), ms); }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export const runtime = 'nodejs';
// Sempre fresh: i monitor esterni devono sapere lo stato reale, no cache.
export const dynamic = 'force-dynamic';

/**
 * Controllo di salute, per i monitor esterni.
 *
 * Tre difetti riparati qui, trovati dalla radiografia del 18/8:
 *
 * ① (021, 238) La risposta pubblica diceva a chiunque QUALI segreti mancano —
 *    `checks.env.error` era l'elenco dei nomi — e riportava il messaggio grezzo
 *    del database. È una mappa gratuita di dove il sito è scoperto. Ora fuori
 *    dallo sviluppo la risposta pubblica è {status, timestamp, cron}; il
 *    dettaglio resta, ma dietro il segreto dei lavori periodici.
 *    31/8/2026 (R183, secondo giro) — `cron` è entrato in quell'elenco: i
 *    battiti dei lavori periodici sono un dato operativo (nome del lavoro e
 *    minuti di ritardo), non un segreto, e sono la cosa che il monitor esterno
 *    deve poter leggere senza chiave. Il messaggio grezzo del database resta
 *    fuori: quello sì che è una mappa.
 *
 * ② (176, 234) Un guasto NON fatale rispondeva 503. Nasceva contro Render, dove
 *    503 su questa rotta voleva dire «istanza morta, riavviala»: bastava che
 *    mancasse la chiave della posta — con cui il sito vende benissimo — per far
 *    togliere dal traffico un'istanza sana.
 *    Su Vercel nessuno spegne niente in base a questa rotta: non ci sono istanze
 *    da riavviare. La regola però resta giusta lo stesso, per un altro motivo:
 *    è il monitor esterno che sveglia una persona alle tre di notte, e va
 *    svegliata solo se il sito non serve una pagina. Fatale è solo questo — il
 *    database e le variabili di Supabase. Il resto è «degradato», e degradato
 *    risponde 200: il monitor lo vede scritto nel corpo e non chiama nessuno.
 *
 * ③ (021) Nessun freno: la rotta interroga il database a ogni chiamata. Sessanta
 *    al minuto per indirizzo bastano a qualunque monitor onesto.
 *    ⚠️ Il freno qui è quello in memoria, e su Vercel la memoria non è condivisa
 *    fra le chiamate: vale dentro una singola istanza tiepida, non su tutte.
 *    Per questa rotta basta — non c'è niente da rubare — ma non prendere questo
 *    punto come prova che il freno del sito regga: quello vero passa da Upstash
 *    (vedi lib/rate-limit.ts).
 */

// Senza queste il sito non risponde: sono le uniche che valgono un 503.
//
// 3/9/2026 — TURNSTILE_SECRET_KEY e' entrata qui, e va detto perche'. Da oggi il controllo
// anti-robot, se la chiave manca, RIFIUTA invece di lasciar passare tutti in silenzio (scelta
// giusta: una difesa spenta che si comporta come una difesa accesa e' peggio di nessuna difesa).
// Il rovescio e' che senza quella chiave, in produzione, si spengono insieme accesso,
// registrazione, contatti e newsletter — cioe' la porta d'ingresso del marketplace. Se e' cosi'
// deve dirlo il semaforo, forte, invece di lasciarlo scoprire al primo cliente che non riesce
// a entrare.
const ENV_VITALI = [
  'NEXT_PUBLIC_SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'NEXT_PUBLIC_APP_URL',
];

// Senza queste manca un pezzo (incassare, spedire posta, far girare i cron) ma
// il sito sta in piedi: si segnala, non si spegne.
//
// UPSTASH_REDIS_REST_URL è entrato in questa lista con il passaggio a Vercel.
// Su Render il sito era UNA macchina accesa, e il freno anti-abuso in memoria
// bastava: il contatore lo vedevano tutte le richieste. Su Vercel ogni richiesta
// può finire su una copia diversa, ognuna col suo contatore che parte da zero —
// dieci tentativi di accesso a testa diventano dieci per ogni copia. Senza
// Upstash il freno non è rotto, è molto più largo di quanto dica il numero
// scritto nel codice. Va visto, quindi va chiesto qui.
//
// Radiografia del 27/8/2026 (R184) — QUI SE NE GUARDAVANO CINQUE SU DODICI.
//
// Le altre sette, quando mancano, non fanno rumore: spengono un pezzo di
// marketplace e lasciano il semaforo verde. La peggiore era mezza coppia
// Upstash. `lib/rate-limit.ts:143` vuole URL **e** token; con uno solo dei due
// ripiega in silenzio sul contatore in memoria — su Vercel, un contatore per
// ogni copia. Qui si guardava solo l'URL: bastava perdere il token per avere il
// freno anti-abuso largo dieci volte tanto e il cruscotto tutto verde. Mezza
// coppia e' peggio di zero, perche' zero non mente.
//
// Il freno che tiene chiuso il buco sta in
// tests/unit/il-semaforo-guarda-i-segreti-che-contano.test.ts: toglie una
// variabile per volta, chiama questa rotta e pretende che se ne accorga.
const ENV_IMPORTANTI = [
  // 3/9/2026 — Da oggi il controllo anti-robot, se la sua chiave manca, RIFIUTA invece di
  // lasciar passare tutti in silenzio. E' la scelta giusta, e ha un rovescio pesante: senza
  // questa chiave, in produzione, si spengono insieme accesso, registrazione, contatti e
  // newsletter. Il sito pero' risponde, quindi non e' un 503: e' un pezzo che manca, e il
  // semaforo lo deve dire forte invece di lasciarlo scoprire al primo cliente che non entra.
  'TURNSTILE_SECRET_KEY',
  // 8/9/2026 — L'ALTRA META', QUELLA CHE STA NEL BROWSER.
  //
  // Qui si guardavano solo i segreti del server, e la chiave pubblica del
  // controllo anti-robot non c'era mai entrata. Se c'e' la segreta ma manca
  // questa, le pagine di accesso e registrazione non disegnano il riquadro,
  // mandano il modulo senza gettone, e il server risponde «CAPTCHA mancante» a
  // tutti: nessuno entra, nessuno si registra — e il semaforo restava verde.
  // Succede da solo il giorno che si ruotano le chiavi su Cloudflare e su
  // Vercel si aggiorna solo la segreta.
  'NEXT_PUBLIC_TURNSTILE_SITE_KEY',
  'STRIPE_SECRET_KEY',
  // 8/9/2026 — Senza questa il checkout passa in silenzio a «solo contanti»
  // (app/checkout/page.tsx: `stripeAvailable = !!STRIPE_PUBLISHABLE_KEY`) anche
  // con STRIPE_SECRET_KEY al suo posto. Il sito risponde, le pagine si aprono,
  // e il negozio semplicemente non incassa piu' con la carta.
  'NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY',
  'STRIPE_WEBHOOK_SECRET',
  // 16/10/2026 — Il segreto del SECONDO indirizzo Stripe, quello degli avvisi
  // sui conti dei negozi («bonifico rifiutato dalla banca del negozio»,
  // «versamenti bloccati»): senza, quegli avvisi vengono respinti
  // (lib/stripe/webhook/firma.ts) e un bonifico rimbalzato non lo vede nessuno.
  'STRIPE_CONNECT_WEBHOOK_SECRET',
  'RESEND_API_KEY',
  // 6/9/2026 — Senza questa, in produzione non parte NESSUNA email: lib/env.ts non
  // ripiega piu' su un mittente che nessuno ha configurato e lib/email/client.ts si
  // ferma prima di chiamare Resend. La chiave da sola non basta — una busta senza
  // mittente verificato Resend la rifiuta — quindi le due variabili si guardano
  // insieme, come la coppia Upstash qui sotto.
  'RESEND_FROM',
  'CRON_SECRET',
  'UPSTASH_REDIS_REST_URL',
  // L'altra meta' della coppia: senza, il freno anti-abuso ripiega in silenzio.
  'UPSTASH_REDIS_REST_TOKEN',
  // Senza, le rotte interne rispondono 503 (lib/api/middleware.ts:348).
  'INTERNAL_API_SECRET',
  // Senza, i link di disiscrizione non si firmano (lib/email/unsubscribe.ts:33).
  'UNSUBSCRIBE_SECRET',
  // Senza, il cookie firmato del ruolo non si fa (middleware.ts:117).
  'MIDDLEWARE_CACHE_SECRET',
  // Senza, nessuno riceve gli allarmi operativi (operational-alerts:440).
  'SUPPORT_EMAIL',
  // Senza la coppia, niente notifiche push (lib/env.ts:68-69).
  'VAPID_PRIVATE_KEY',
  'NEXT_PUBLIC_VAPID_PUBLIC_KEY',
  // 30/8/2026 (R142) — Senza, il tetto di spesa verso Anthropic vale zero, e
  // zero qui vuol dire NESSUN tetto (lib/ai/run.ts: `if (!(limitEur > 0)) return`).
  // Il freno c'e' ed e' spento, e la prima notizia sarebbe la fattura.
  'AI_GLOBAL_DAILY_BUDGET_EUR',
];

export async function GET(request: Request) {
  const startedAt = Date.now();
  // `stato`/`esaminate`/`attese` li aggiunge il verdetto sulle variabili: dicono
  // COME sta messa una spunta rossa (manca / coppia a meta' / non l'ho potuta
  // guardare) e su quante misure si regge una spunta verde. Escono solo a chi ha
  // il segreto, come tutto il resto di `checks`.
  const checks: Record<
    string,
    { ok: boolean; latencyMs?: number; error?: string; stato?: string; esaminate?: number; attese?: number }
  > = {};

  // 22/8/2026 — UN 429 SU QUESTA ROTTA VALE COME «ISTANZA MORTA».
  //
  // Chi sorveglia il sito chiama questo indirizzo e guarda una cosa sola: la
  // risposta è 2xx? Qualunque altra cosa è un guasto. Qui sopra le sessanta
  // chiamate al minuto rispondevamo 429, e il sorvegliante concludeva che
  // l'istanza era caduta — su un'istanza perfettamente viva.
  //
  // Peggio: `getClientIp` restituisce la stringa fissa `'unknown'` quando non
  // trova né `x-forwarded-for` né `x-real-ip`. Tutte le sonde interne, che
  // quelle intestazioni non le mandano, finivano nello stesso contatore da
  // sessanta: bastavano due monitor per far sembrare morto il sito.
  //
  // Adesso: le sonde senza `x-forwarded-for` non passano dal freno, la soglia
  // è alta abbastanza che nessun monitor onesto la tocchi, e sopra soglia si
  // risponde 200 con un corpo minimo — l'abuso non costa una query al
  // database, ma non produce nemmeno un falso allarme.
  const daFuori = !!request.headers.get('x-forwarded-for');
  if (daFuori) {
    const freno = await rateLimitAsync({
      key: `health:${getClientIp(request)}`,
      max: 600,
      windowMs: 60_000,
    });
    if (!freno.allowed) {
      return NextResponse.json(
        { status: 'ok', throttled: true, timestamp: new Date().toISOString() },
        { status: 200, headers: { 'cache-control': 'no-store' } },
      );
    }
  }

  // Check 1: Supabase DB raggiungibile, con un tetto di tempo.
  const TETTO_MS = 3000;
  try {
    const admin = getAdminSupabase();
    const t0 = Date.now();
    const query = admin.from('categories').select('id').limit(1);
    const esito = await Promise.race([
      query.then(({ error }) => ({ scaduto: false as const, error })),
      new Promise<{ scaduto: true; error: null }>((r) =>
        setTimeout(() => r({ scaduto: true, error: null }), TETTO_MS)),
    ]);
    checks.db = esito.scaduto
      ? { ok: false, latencyMs: TETTO_MS, error: `nessuna risposta entro ${TETTO_MS}ms` }
      : { ok: !esito.error, latencyMs: Date.now() - t0, error: esito.error?.message };
  } catch (e) {
    checks.db = { ok: false, error: e instanceof Error ? e.message : 'unknown' };
  }

  // Chi ha il segreto dei lavori periodici vede il dettaglio interno. Decide
  // QUANTO si racconta, non piu' QUALI controlli si fanno: i controlli adesso
  // si fanno tutti comunque (vedi il blocco qui sotto).
  // R23-009 — ripulito come il gettone (vedi withCronAuth): con un «a capo» in fondo al segreto
  // su Vercel il dettaglio non lo vedeva più nessuno.
  const segreto = process.env.CRON_SECRET?.trim();
  const autorizzato =
    process.env.NODE_ENV !== 'production' ||
    // 22/8/2026 — era `=== \`Bearer ${segreto}\``. Un confronto che esce al
    // primo carattere diverso racconta, col tempo di risposta, quanti
    // caratteri iniziali hai azzeccato: il segreto si ricostruisce da fuori un
    // carattere alla volta. Il progetto aveva già lo strumento giusto, chiuso
    // in un altro file.
    (!!segreto && segretiCombaciano(gettoneBearer(request.headers.get('authorization')), segreto));

  /**
   * Check 2 (R183): I LAVORI PERIODICI BATTONO ANCORA?
   *
   * `operational-alerts` sorveglia tutti gli altri, ma nessuno sorvegliava lui:
   * se moriva, smetteva di guardare ordini fermi, negozi non pagati e contanti
   * che non quadrano — e il monitor esterno restava verde, perche' qui si
   * guardavano solo database e variabili. `lib/cron-health.ts` dichiarava
   * addirittura che il caso era «coperto dal monitor uptime esterno su
   * /api/health»: non lo era.
   *
   * Un lavoro fermo e' `degraded`, non `unhealthy`: 503 qui vuol dire «ammazza
   * il processo», e un cron indietro non si ripara riavviando il sito.
   *
   * 31/8/2026 (R183, secondo giro) — ERA CIECO PROPRIO PER CHI GUARDA, E VERDE
   * SU ZERO LAVORI.
   *
   * ① Stava dentro `if (autorizzato)`, e in produzione «autorizzato» vuol dire
   *    mandare il segreto dei cron. Ma chi interroga questa rotta e' il monitor
   *    esterno (UptimeRobot / BetterStack, CHANGELOG:44), che quel segreto non
   *    lo manda — e non lo deve mandare. Misurato con tutti e dieci i lavori
   *    fermi da dieci giorni: col segreto usciva `degraded` e l'elenco
   *    completo, da anonimo usciva 200 {"status":"ok"}. Il battito di un lavoro
   *    periodico e' un dato operativo, non un segreto: nome del lavoro e minuti
   *    di ritardo escono a chiunque; il messaggio grezzo del database no, resta
   *    in `dettaglio` per chi ha la chiave.
   *    Prezzo: una lettura in piu' anche per le chiamate anonime. Si paga
   *    volentieri — un semaforo che mente a chi lo guarda non vale la query che
   *    risparmia — e sopra le 600 chiamate al minuto per indirizzo il freno qui
   *    sopra taglia prima di arrivare fin qui.
   *
   * ② Con la tabella dei battiti vuota, o con tutte le date a NULL, la risposta
   *    era {"ok":true}: zero lavori esaminati, spunta verde, mentre TUTTI i
   *    lavori periodici erano fermi. Succede da solo a ogni ambiente nuovo e
   *    dopo ogni ripristino del database. Adesso la risposta porta il conto di
   *    quanti lavori ha guardato su quanti ne doveva guardare, e uno che non li
   *    ha visti tutti non si dichiara sano: un verde su zero e un verde su
   *    dieci non si assomigliano piu'.
   */
  const attesi = Object.keys(SOGLIE_VISTE_DA_FUORI).length;
  let cron: EsitoBattiti;
  // Il messaggio grezzo del database e' una mappa di dov'e' scoperto il sito:
  // esce solo con il segreto in mano.
  let dettaglioBattiti: string | undefined;
  // 5/11/2026 — Col database che non ha risposto entro il tetto, i battiti non si leggono: la seconda
  // lettura sullo stesso database lento teneva appesa la risposta per altri venti secondi, invece di
  // dire subito «rallentato». Come fa la gemella /api/health/ready.
  if (!checks.db.ok) {
    cron = battitiNonLetti(attesi, 'battiti non letti: il database non risponde');
  } else try {
    const admin = getAdminSupabase();
    const { data, error } = await conTetto(admin.from('cron_heartbeats').select('name, last_run_at'), TETTO_LETTURA_MS);
    if (error) {
      cron = battitiNonLetti(attesi, 'battiti non leggibili');
      dettaglioBattiti = error.message;
    } else {
      cron = esitoBattiti((data ?? []) as CronHeartbeat[], Date.now(), SOGLIE_VISTE_DA_FUORI);
    }
  } catch (e) {
    cron = battitiNonLetti(attesi, 'battiti non leggibili');
    dettaglioBattiti = e instanceof Error ? e.message : 'unknown';
  }

  /**
   * 8/9/2026 — QUELLO CHE HA IL BROWSER NON SI LEGGE DA `process.env[nome]`.
   *
   * Le `NEXT_PUBLIC_*` non le legge il server: Next le stampa DENTRO il
   * pacchetto costruito, a tempo di costruzione, e il browser legge quelle. Ma
   * `process.env[nome]`, con il nome dentro una variabile, Next non lo
   * sostituisce: legge l'ambiente del server adesso, che e' un'altra domanda e
   * puo' rispondere il contrario — per esempio dopo una rotazione di chiavi
   * senza nuovo rilascio.
   *
   * L'unica forma che Next sostituisce e' il nome scritto per esteso. Quindi le
   * variabili del browser si elencano qui a mano, una per una: e' brutto, ed e'
   * l'unico modo di misurare davvero cosa vede il cliente invece di misurare
   * un'altra cosa e chiamarla con lo stesso nome.
   *
   * Chi aggiunge una `NEXT_PUBLIC_*` a ENV_IMPORTANTI e si dimentica questa
   * riga non ottiene un verde: `misuraVariabili` risponde `non_misurabile` e il
   * semaforo passa a «degradato» dicendo quale non ha potuto guardare.
   */
  const nelPacchettoDelBrowser: Record<string, string | undefined> = {
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY,
    NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY,
    NEXT_PUBLIC_VAPID_PUBLIC_KEY: process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY,
  };

  /**
   * Le vitali restano una lettura secca dell'ambiente del server, e non passano
   * dal verdetto con le tre risposte. E' voluto: qui `ok:false` vale 503, cioe'
   * «ammazza il processo». Un 503 perche' non si e' RIUSCITI A MISURARE sarebbe
   * lo stesso errore gia' riparato col database lento — un dubbio nostro che
   * diventa un blackout per mano nostra. Il dubbio si dice, non si esegue.
   * Le tre `NEXT_PUBLIC_*` vitali, se mancano davvero, il sito non lo serve
   * comunque: se ne accorge la prima pagina, non serve che se ne accorga il
   * semaforo per primo.
   */
  const mancantiVitali = ENV_VITALI.filter((k) => !valorePresente(process.env[k]));
  checks.env = { ok: mancantiVitali.length === 0, error: mancantiVitali.join(',') || undefined };

  // Le importanti invece passano dal verdetto puro: conosce le coppie (mezza
  // coppia e' peggio di zero, perche' zero non mente) e sa dire «non l'ho
  // potuto guardare» invece di tacere. Il verdetto vive in lib/health-env.ts,
  // dove una prova lo puo' eseguire senza montare mezzo mondo.
  const variabili = esitoVariabili(
    misuraVariabili(ENV_IMPORTANTI, (nome) => process.env[nome], nelPacchettoDelBrowser),
    ENV_IMPORTANTI,
  );
  checks.envOpzionali = variabili;

  /**
   * 4/12/2026 — LA POSTA SPENTA HA UNA RIGA SUA.
   *
   * Senza RESEND_API_KEY o RESEND_FROM non parte nessuna email (lib/email/client.ts): né il «Nuovo
   * ordine» al negozio né la conferma al cliente, e l'ordine nasce lo stesso. Il semaforo lo diceva
   * solo dentro l'elenco «mancano: …», in mezzo a Stripe e Upstash, senza dire cosa voleva dire.
   * Adesso lo dice col suo nome, con quello che non arriva e come si riaccende; e dice anche quando
   * manca SUPPORT_EMAIL, la casella degli allarmi. Solo nel dettaglio per chi ha il segreto, come le
   * variabili: quali chiavi mancano non si dice al mondo.
   */
  const senzaPosta = ['RESEND_API_KEY', 'RESEND_FROM'].filter((k) => !valorePresente(process.env[k]));
  const senzaCasellaAllarmi = !valorePresente(process.env.SUPPORT_EMAIL);
  const casellaAllarmi = 'SUPPORT_EMAIL manca: gli allarmi operativi non arrivano a nessuna casella.';
  checks.posta = senzaPosta.length > 0
    ? {
        ok: false,
        stato: 'spenta',
        error:
          `posta del sito spenta (manca ${senzaPosta.join(' e ')}): non parte nessuna email, né il «Nuovo ordine» al negozio ` +
          'né la conferma al cliente, e gli ordini nascono lo stesso. Sul sito vero le email di servizio restano in coda ' +
          'e partono se la posta torna entro 3 giorni. ' + (senzaCasellaAllarmi ? `${casellaAllarmi} ` : '') +
          'Per accenderla: RESEND_API_KEY e RESEND_FROM (un mittente del dominio verificato su Resend) su Vercel, ' +
          'Production, poi va rifatto il deploy',
      }
    : senzaCasellaAllarmi
      ? { ok: false, stato: 'accesa, senza casella degli allarmi', error: `${casellaAllarmi} Va messa su Vercel (Production), poi va rifatto il deploy` }
      : { ok: true, stato: 'accesa' };

  /**
   * Check 4 (R30-009): LE FOTO DEL SITO ARRIVANO ANCORA?
   *
   * Se l'abbonamento Supabase scade, la trasformazione delle foto (`/render/image/`) risponde 403 e
   * la vetrina resta senza foto, con tutto il resto verde. Qui si chiede una foto vera di un
   * prodotto in vendita, nello stesso modo del sito (lib/image-url.ts, controllaTrasformazioneFoto).
   * Non fatale: `degradato` con 200, come un lavoro periodico fermo. La cura è
   * NEXT_PUBLIC_FOTO_SENZA_TRASFORMAZIONE=1 e un nuovo deploy, o rinnovare il piano.
   * Senza una foto dello Storage da chiedere (o col database giù) il controllo si salta.
   */
  if (checks.db.ok) {
    try {
      const admin = getAdminSupabase();
      const { data } = await conTetto(admin
        .from('products')
        .select('images')
        .eq('status', 'available')
        .not('images', 'is', null)
        .limit(20), TETTO_LETTURA_MS);
      const urlFoto = ((data ?? []) as { images?: unknown }[])
        .flatMap((p) => (Array.isArray(p.images) ? p.images : []))
        .find((u): u is string => typeof u === 'string' && u.includes('/storage/v1/object/public/'));
      const foto = await controllaTrasformazioneFoto({ fetch, timeoutMs: 2000, urlFoto });
      if (foto === 'degradato') {
        checks.foto = { ok: false, stato: 'degradato', error: 'la trasformazione delle foto di Supabase non risponde: le foto del sito non arrivano' };
      } else if (foto === 'ok') {
        checks.foto = { ok: true, stato: 'ok' };
      }
    } catch {
      // Una lettura che non va non dice niente sulle foto: il controllo si salta.
    }
  }

  /**
   * Check 5 (R03-004, 20/11/2026): IL REGISTRATORE DEGLI ERRORI È ACCESO?
   *
   * Senza la chiave pubblica di Sentry (DSN) un errore del sito finisce solo nei log di Vercel, che
   * non guarda nessuno: il giorno del lancio non lo vedrebbe nessuno, e qui non lo diceva niente. Il
   * registratore si accende da solo appena la chiave c'è: il server (sentry.server.config.ts,
   * lib/logger.ts) legge `NEXT_PUBLIC_SENTRY_DSN` o `SENTRY_DSN`, il browser solo
   * `NEXT_PUBLIC_SENTRY_DSN`, stampata nel pacchetto quando si costruisce (per esteso, come le altre
   * qui sopra). Si dice a tutti, anche al monitor senza segreto: la chiave è pubblica per natura (sta
   * nelle pagine), quindi sapere se c'è non apre niente. Il colore del semaforo non cambia: il sito
   * vende anche senza. Lo stesso avviso lo manda il sorvegliante (operational-alerts) agli
   * amministratori, una volta al giorno.
   */
  const dsnDelBrowser = process.env.NEXT_PUBLIC_SENTRY_DSN?.trim();
  const registratoreServer = !!dsnDelBrowser || !!process.env.SENTRY_DSN?.trim();
  const registratoreErrori = !registratoreServer ? 'spento' : dsnDelBrowser ? 'acceso' : 'acceso solo sul server';
  /**
   * 28/11/2026 (onda 3, R16-001) — IL CONTO DEGLI ERRORI DIPENDE DA UN'ALTRA CHIAVE CHE PUÒ MANCARE.
   *
   * Col registratore spento il semaforo diceva «gli errori del server li conta il sorvegliante»: ma
   * quel conto (lib/logger.ts, `contaErroreDelSito`) vive nello stesso Upstash del freno anti-abuso, e
   * senza le sue due variabili non si conta niente e l'allarme ERRORI_DEL_SITO non può suonare. Era
   * proprio il caso del registro: un errore che non vede nessuno, con un semaforo che rassicurava.
   * Adesso lo dice. Solo nel dettaglio per chi ha il segreto: quali chiavi mancano non si dice a tutti.
   */
  const contoDegliErrori =
    valorePresente(process.env.UPSTASH_REDIS_REST_URL) && valorePresente(process.env.UPSTASH_REDIS_REST_TOKEN);
  checks.registratore = {
    ok: registratoreErrori === 'acceso',
    stato: registratoreErrori,
    ...(registratoreErrori === 'acceso'
      ? {}
      : {
          error: registratoreErrori === 'spento'
            // R01-005 — Spento per scelta: si dice dove si vedono gli errori, non solo cosa manca.
            ? contoDegliErrori
              ? 'registratore degli errori (Sentry) spento: gli errori del server li conta il sorvegliante e li dice con l\'allarme ERRORI_DEL_SITO, i dettagli sono nei log di Vercel. Per accenderlo: NEXT_PUBLIC_SENTRY_DSN su Vercel, poi va rifatto il deploy'
              : 'registratore degli errori (Sentry) spento, e nessuno conta gli errori del server: il conto dell\'allarme ERRORI_DEL_SITO vive in Upstash, che manca (UPSTASH_REDIS_REST_URL e UPSTASH_REDIS_REST_TOKEN). Un errore del sito resta solo nei log di Vercel e non lo vede nessuno. Per vederli: NEXT_PUBLIC_SENTRY_DSN su Vercel, oppure le due variabili di Upstash, poi va rifatto il deploy'
            : 'gli errori nelle pagine dei clienti non arrivano: manca NEXT_PUBLIC_SENTRY_DSN su Vercel (poi va rifatto il deploy)',
        }),
  };

  /**
   * 22/8/2026 — UN DATABASE LENTO FACEVA RIAVVIARE UN'ISTANZA SANA.
   *
   * Questa rotta e' quella che l'hosting interroga per decidere se il processo
   * e' vivo: se risponde 503 lo ammazza e lo riavvia. Ma qui bastava che il
   * database non rispondesse entro tre secondi per far uscire un 503 — e un
   * database lento e' esattamente il momento in cui NON si vuole riavviare
   * niente: si perdono le richieste in corso, il processo riparte, ritrova lo
   * stesso database lento, e riparte di nuovo. Un rallentamento diventa un
   * blackout, per mano nostra.
   *
   * I due significati adesso sono separati. Qui si risponde alla domanda «e'
   * vivo questo processo?», che dipende solo dalle variabili vitali: se
   * mancano quelle, il processo non puo' funzionare e riavviarlo ha senso.
   * Il database lento diventa `degraded` con 200: il corpo lo dice, i
   * cruscotti lo vedono, e nessuno riavvia niente.
   *
   * La domanda «e' pronto a servire?» — quella che include il database — vive
   * su /api/health/ready, che il monitor esterno interroga per avvisare senza
   * avere il potere di riavviare.
   */
  const processoMorto = !checks.env.ok;
  const degradato = !processoMorto && (!checks.db.ok || !checks.envOpzionali.ok || !cron.ok || checks.foto?.ok === false);
  const status = processoMorto ? 'unhealthy' : degradato ? 'degraded' : 'ok';
  const httpStatus = processoMorto ? 503 : 200;

  // Il dettaglio lo vede chi ha il segreto dei lavori periodici, non il mondo.
  // I battiti no: quelli sono la sola cosa che il monitor esterno deve poter
  // leggere anche senza chiave, altrimenti guarda un semaforo che non guarda
  // niente (R183, secondo giro).
  const corpo = autorizzato
    ? {
        status,
        timestamp: new Date().toISOString(),
        // Su Vercel questo NON è «da quanto il sito è su»: è l'età della singola
        // copia che ha risposto, spesso pochi secondi. Si tiene perché in locale
        // dice ancora la verità, ma non è un dato su cui ragionare in produzione.
        uptimeSec: process.uptime?.() ?? null,
        latencyMs: Date.now() - startedAt,
        registratoreErrori,
        checks: { ...checks, cron: dettaglioBattiti ? { ...cron, dettaglio: dettaglioBattiti } : cron },
      }
    : { status, timestamp: new Date().toISOString(), cron, registratoreErrori };

  return NextResponse.json(corpo, { status: httpStatus, headers: { 'cache-control': 'no-store' } });
}
