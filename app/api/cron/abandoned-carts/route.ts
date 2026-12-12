import { NextResponse } from 'next/server';
import { sendEmail } from '@/lib/email/client';
import { preparaEmailCicloDiVita } from '@/lib/email/templates';
import { getAdminSupabase } from '@/lib/supabase/server';
import { withCronAuth } from '@/lib/api/middleware';
import { chiamataDelCalendario, chiamataDelCalendarioFerma, rispostaDelFermo } from '@/lib/cron/fermo-dei-lavori';
import { oraPiacenza } from '@/lib/tempo-piacenza';
import { ApiErrors } from '@/lib/api/responses';
import { logger } from '@/lib/logger';
import { potaCarrelliRecuperati } from '@/lib/carrelli-abbandonati';

/**
 * Cron endpoint per inviare email "Hai dimenticato qualcosa" agli utenti
 * che hanno abbandonato il carrello da > 4h.
 *
 * Esperti senior consultati:
 * - CRM Manager: "Recovery email a 4h post-abbandono = sweet spot
 *   tra urgenza e rispetto utente. > 24h = troppo tardi."
 * - Behavioral Scientist: "Show carrello content visivo + 1 CTA forte.
 *   Niente vendita aggressiva."
 * - Trust & Safety: "Idempotent via recovery_email_sent_at flag = mai 2 email."
 *
 * Cadenza: ogni ora. Chi la fa partire sta in `vercel.json` → `crons`.
 * A mano si chiama così:
 *   curl -H "Authorization: Bearer $CRON_SECRET" https://yoursite/api/cron/abandoned-carts
 */

export const runtime = 'nodejs';

/**
 * 31/10/2026 — UN PROMEMORIA «4 ORE» NON PARTE PER UN CARRELLO DI SETTIMANE FA.
 *
 * `list_abandoned_carts_to_recover` (migrazione 029) guarda solo che il carrello
 * sia fermo da PIU' di quattro ore: nessun tetto. E un invio saltato perche' la
 * posta e' spenta rimette il carrello in lista (vedi il ramo «skipped» qui
 * sotto). Il giorno in cui la posta si accende, chi aveva dato il consenso
 * avrebbe ricevuto «hai dimenticato qualcosa» per una spesa lasciata a
 * settembre. Oltre due giorni il promemoria non aiuta piu' a pagare, disturba:
 * il carrello si segna come gestito e non si scrive.
 */
const ETA_MASSIMA_PROMEMORIA_ORE = 48;

function troppoVecchio(ultimaAttivita: unknown): boolean {
  if (typeof ultimaAttivita !== 'string') return false;
  const quando = Date.parse(ultimaAttivita);
  return Number.isFinite(quando) && Date.now() - quando > ETA_MASSIMA_PROMEMORIA_ORE * 3_600_000;
}

/**
 * 5/11/2026 — IL PROMEMORIA NON PARTE DI NOTTE.
 *
 * Il calendario fa girare questo lavoro ogni ora, giorno e notte: un carrello lasciato alle 22:40
 * diventava idoneo alle 02:40 e l'email commerciale partiva alle tre. Fuori dalle 8-21 di Piacenza
 * il giro del calendario esce senza toccare niente: i carrelli restano idonei per il primo giro del
 * mattino (il tetto delle 48 ore resta). Un giro a mano parte quando lo si chiede.
 */
const ORA_PRIMA = 8;
const ORA_ULTIMA = 21;
function oraDiSilenzio(ora: number): boolean {
  return ora < ORA_PRIMA || ora >= ORA_ULTIMA;
}

/**
 * 17/11/2026 (R30-003) — IL CARRELLO CHIUSO SENZA EMAIL NON SI SPACCIA PER UN PROMEMORIA.
 *
 * Il segno `recovery_email_sent_at` lo leggeva il conto della campagna (lib/carrelli-abbandonati.ts)
 * come «email partita», ma qui lo si metteva anche ai carrelli chiusi senza scrivere niente. Ora
 * il segno di questi è la loro ultima attività (il conto li riconosce: `chiusoSenzaEmail`).
 * La scrittura vale solo se il carrello è ancora quello letto: se nel frattempo è cambiato
 * (`last_activity` diversa) non si tocca, e il giro dopo lo rivaluta da capo. Se la lista non
 * porta l'ultima attività si segna come prima.
 */
type CarrelloInLista = { user_id: string; last_activity?: string | null };
// R04-005 — Dopo la rivendicazione, se l'email non parte (invio fallito o modello mancante) il segno
// «avvisato» c'è ma la posta no: il segno diventa l'ultima attività, come per i carrelli chiusi
// senza email, così il conto «inviati» non lo prende. Non si riprova (potrebbe essere già uscita).
async function segnoSenzaEmailPartita(supa: ReturnType<typeof getAdminSupabase>, c: CarrelloInLista): Promise<void> {
  if (typeof c.last_activity !== 'string' || !c.last_activity) return;
  const { error } = await supa
    .from('abandoned_carts')
    .update({ recovery_email_sent_at: c.last_activity })
    .eq('user_id', c.user_id)
    .eq('last_activity', c.last_activity);
  if (error) logger.error('[abandoned-carts] email non partita e segno non corretto', { user: c.user_id, message: error.message });
}

async function chiudiSenzaEmail(
  supa: ReturnType<typeof getAdminSupabase>,
  c: CarrelloInLista,
): Promise<{ error: { message: string } | null }> {
  if (typeof c.last_activity !== 'string' || !c.last_activity) {
    const { error } = await supa.rpc('mark_abandoned_cart_email_sent', { p_user: c.user_id });
    return { error };
  }
  const { error } = await supa
    .from('abandoned_carts')
    .update({ recovery_email_sent_at: c.last_activity })
    .eq('user_id', c.user_id)
    .eq('last_activity', c.last_activity)
    .is('recovery_email_sent_at', null);
  return { error };
}

const handler = withCronAuth(async (req): Promise<NextResponse> => {
  // 31/10/2026 — Il fermo dei lavori a orario: dopo il segreto, prima di tutto il resto (lib/cron/fermo-dei-lavori.ts).
  if (chiamataDelCalendarioFerma(req)) return rispostaDelFermo();
  if (chiamataDelCalendario(req) && oraDiSilenzio(oraPiacenza())) {
    return NextResponse.json({ ok: true, skipped: 'ore di silenzio (8-21 a Piacenza)', sent: 0 });
  }
  // 27/8/2026 (R009) — IL CLIENT AMMINISTRATIVO SI PRENDE DA UN POSTO SOLO.
  // Qui se ne costruiva uno a mano: cinque copie in giro per il progetto, e
  // ognuna e' un posto in piu' da ricordare il giorno in cui la chiave di
  // servizio va ruotata o vanno cambiate le opzioni del client (per esempio per
  // mettere un tetto di tempo). Dimenticarne una vuol dire una rotta che smette
  // di funzionare in silenzio. `getAdminSupabase()` tiene da parte un client
  // solo (#245: ogni client porta la sua coda di connessioni e i suoi timer).
  let supa;
  try { supa = getAdminSupabase(); } catch (e) { return ApiErrors.unavailable(e instanceof Error ? e.message : 'service unavailable'); }

  const { data, error } = await supa.rpc('list_abandoned_carts_to_recover', { min_hours: 4 });
  if (error) return ApiErrors.internal(error.message);

  const candidates = (data ?? []) as Array<{ user_id: string; email: string; full_name: string | null; cart_data: unknown; cart_total: number; last_activity?: string | null }>;
  let sent = 0, errors = 0, skipped = 0, giaPresi = 0;

  /**
   * 22/8/2026 — UNA DOMANDA AL DATABASE PER OGNI PERSONA, DENTRO IL CICLO.
   *
   * Il consenso si leggeva una riga alla volta: con duecento carrelli
   * abbandonati erano duecento andate e ritorno, in fila una dopo l'altra,
   * dentro un lavoro che ha un tempo massimo. Il giro non falliva: si fermava
   * a metà quando scadeva il tempo, e i carrelli rimasti li riprovava il giro
   * dopo, sempre fermandosi allo stesso punto.
   *
   * Qui la domanda si fa una volta sola, per tutti.
   */
  const consensoPerPersona = new Map<string, boolean>();
  if (candidates.length > 0) {
    const { data: profili, error: errProfili } = await supa
      .from('profiles')
      .select('id, email_marketing')
      .in('id', candidates.map((c) => c.user_id));
    // 31/10/2026 — Senza questa riga un timeout svuotava la mappa: ogni persona
    // risultava «senza consenso», ogni carrello veniva segnato gestito per
    // sempre senza un messaggio, e il giro rispondeva 200. Un consenso non letto
    // non e' un no: non si tocca nessun carrello e il giro lo dice.
    if (errProfili) {
      logger.error('[abandoned-carts] consensi non letti: nessun carrello toccato', { message: errProfili.message });
      return ApiErrors.unavailable('Consensi non leggibili, riprovo al prossimo giro');
    }
    for (const p of (profili ?? []) as Array<{ id: string; email_marketing: boolean | null }>) {
      consensoPerPersona.set(p.id, !!p.email_marketing);
    }
  }

  /**
   * 11/12/2026 — IL PROMEMORIA NON ELENCA MERCE CHE NON VENDIAMO PIU'.
   *
   * `cart_data` e' la fotografia del carrello di quando e' stato lasciato. L'11/12 su 5 carrelli
   * abbandonati senza email partita, 4 contenevano un prodotto la cui riga in `products` non c'e'
   * piu' (per esempio il miele d'acacia da 8,50 € o la tinta da 8,90 €): l'email li avrebbe
   * elencati come «hai dimenticato questo». La pagina del carrello li mostra gia' come «Non piu'
   * disponibile»; qui si fa lo stesso: nell'email restano solo le righe il cui prodotto esiste ed
   * e' in vendita ('available'). Un carrello che resta vuoto si chiude senza email.
   * Una domanda sola per tutti i prodotti, come per i consensi. Se la lettura fallisce non si
   * spedisce niente in questo giro: meglio nessuna email che un'email con merce che non c'e'.
   * Non si scrive niente sui carrelli oltre ai segni che il giro gia' mette.
   */
  const idDelleRighe = (cartData: unknown): string[] =>
    Array.isArray(cartData)
      ? cartData
          .map((r) => (r && typeof r === 'object' ? (r as { id?: unknown }).id : undefined))
          .filter((id): id is string => typeof id === 'string' && id.length > 0)
      : [];
  const idProdotti = Array.from(new Set(candidates.flatMap((c) => idDelleRighe(c.cart_data))));
  const inVendita = new Set<string>();
  let prodottiNonLetti = false;
  if (idProdotti.length > 0) {
    const { data: prodotti, error: errProdotti } = await supa
      .from('products')
      .select('id, status')
      .in('id', idProdotti);
    if (errProdotti || !Array.isArray(prodotti)) {
      prodottiNonLetti = true;
      errors++;
      logger.error('[abandoned-carts] prodotti non letti: nessun promemoria in questo giro', {
        message: errProdotti?.message ?? 'risposta vuota',
      });
    } else {
      for (const p of prodotti as Array<{ id: string; status: string | null }>) {
        if (p.status === 'available') inVendita.add(p.id);
      }
    }
  }

  for (const c of candidates) {
    if (troppoVecchio(c.last_activity)) {
      skipped++;
      // R30-003 — Anche questo si chiude senza scrivere: stesso segno «senza email» del ramo sotto.
      const { error: errMarca } = await chiudiSenzaEmail(supa, c);
      if (errMarca) logger.error('[abandoned-carts] marcatura fallita (carrello troppo vecchio)', errMarca);
      continue;
    }
    // Consenso: l'email di recupero carrello è marketing → inviala solo a chi
    // ha dato consenso (email_marketing). Senza consenso: marca come gestito
    // così il cron non riprova ad ogni giro.
    if (!consensoPerPersona.get(c.user_id)) {
      skipped++;
      const { error: errMarca } = await chiudiSenzaEmail(supa, c);
      if (errMarca) logger.error('[abandoned-carts] marcatura fallita (senza consenso)', errMarca);
      continue;
    }

    // 11/12/2026 — Prodotti non letti: il carrello non si tocca, il giro dopo ci riprova.
    if (prodottiNonLetti) continue;
    // Solo le righe il cui prodotto esiste ed è in vendita. Un carrello che aveva righe e non ne
    // ha più nessuna viva si chiude senza email, con lo stesso segno dei carrelli senza consenso.
    const righeIniziali = Array.isArray(c.cart_data) ? (c.cart_data as Array<{ id?: unknown; quantity?: number; name?: string }>) : null;
    const righeVive = righeIniziali
      ? righeIniziali.filter((r) => r && typeof r === 'object' && typeof r.id === 'string' && inVendita.has(r.id))
      : null;
    if (righeIniziali && righeIniziali.length > 0 && righeVive && righeVive.length === 0) {
      skipped++;
      const { error: errMarca } = await chiudiSenzaEmail(supa, c);
      if (errMarca) logger.error('[abandoned-carts] marcatura fallita (solo prodotti non più in vendita)', errMarca);
      continue;
    }

    // 183 — Prima si spediva e POI si marcava, senza guardare l'esito della
    // marcatura. Se la marcatura falliva, al giro dopo la stessa persona
    // riceveva la stessa email; e chi la riceve due volte la segna come spam.
    // Ora si rivendica prima: si scrive solo a chi si è riusciti a marcare.
    //
    // 31/10/2026 — La rivendicazione pero' guardava solo l'errore: la funzione
    // scriveva il segno anche se c'era gia', e non diceva niente. Due giri
    // partiti insieme (Vercel e cron-job.org alla stessa ora) leggevano lo
    // stesso carrello, lo «rivendicavano» tutti e due e spedivano due volte.
    // R18-001 — La 166 (la funzione che risponde vero o falso) il 5/11 in produzione
    // non c'era: la funzione vecchia risponde vuoto, e il vuoto valeva «preso». Ora la
    // rivendicazione la scrive il giro, con la condizione dentro la scrittura:
    // segna solo se il segno non c'e' e rende la riga solo a chi l'ha segnata.
    // Il secondo giro non prende niente e non spedisce, con la 166 o senza.
    const { data: preso, error: errClaim } = await supa
      .from('abandoned_carts')
      .update({ recovery_email_sent_at: new Date().toISOString() })
      .eq('user_id', c.user_id)
      .is('recovery_email_sent_at', null)
      .select('user_id')
      .maybeSingle();
    if (errClaim) {
      logger.error('[abandoned-carts] rivendicazione fallita, non spedisco', errClaim);
      errors++;
      continue;
    }
    if (!preso) {
      giaPresi++;
      continue;
    }
    // 6/9/2026 — QUESTA EMAIL PARTIVA NUDA, MENTRE IL TEMPLATE ESISTEVA GIA'.
    //
    // Qui si costruivano a mano quattro paragrafi: niente <html>, niente testata
    // col nome MyCity, niente piede coi link legali, e un pulsante terracotta
    // scritto a mano. Intanto `lib/email/templates.ts` aveva gia'
    // `abandoned_cart_4h` dentro il guscio comune, con lo stesso tag. Due case
    // per lo stesso messaggio: quella che parte davvero era la nuda, cioe' la
    // meno riconoscibile proprio nell'email che deve riportare a pagare.
    //
    // Il totale continua a NON comparire, ed e' voluto (vedi il template):
    // `cart_total` e' la fotografia di quando il carrello e' stato lasciato e
    // puo' non esistere piu'. La lista di cosa c'e' dentro basta a far tornare;
    // il totale vero lo dice il carrello, che lo rilegge dal database.
    const messaggio = preparaEmailCicloDiVita('abandoned_cart_4h', {
      name: c.full_name,
      cartItems: righeVive as Array<{ quantity?: number; name?: string }> | null,
    });
    if (!messaggio) {
      logger.error('[abandoned-carts] template abandoned_cart_4h introvabile, non spedisco');
      errors++;
      await segnoSenzaEmailPartita(supa, c);
      continue;
    }
    const res = await sendEmail({
      to: c.email,
      subject: messaggio.subject,
      html: messaggio.html,
      text: messaggio.text,
      tags: [{ name: 'template', value: 'abandoned_cart_4h' }],
      // 15/10/2026 (R24) — E' una email commerciale (parte solo a chi ha dato
      // il consenso, qui sopra) e lo DICHIARA: da oggi chi non dichiara niente
      // spedisce un messaggio di servizio, senza il modo di smettere.
      tipo: 'marketing',
    });
    if ('ok' in res && res.ok) {
      sent++;
    } else if ('skipped' in res && res.skipped) {
      // 27/10/2026 — Il carrello e' segnato «avvisato» PRIMA di spedire (cosi'
      // due giri non scrivono due volte). Se pero' l'invio salta perche' la
      // posta non e' configurata, il segno restava e il promemoria non partiva
      // mai piu'. Il segno si toglie: il giro dopo, a posta pronta, ci riprova.
      errors++;
      // R03-002 — Il segno si toglie solo se il carrello è ancora quello letto: se nel frattempo è
      // cambiato, il segno che c'è non è più il nostro e non si cancella.
      let rilascio = supa
        .from('abandoned_carts')
        .update({ recovery_email_sent_at: null })
        .eq('user_id', c.user_id);
      if (typeof c.last_activity === 'string' && c.last_activity) rilascio = rilascio.eq('last_activity', c.last_activity);
      const { error: errRilascio } = await rilascio;
      if (errRilascio) {
        logger.error('[abandoned-carts] invio saltato e carrello NON rimesso da avvisare', {
          user: c.user_id, motivo: res.reason, message: errRilascio.message,
        });
      }
    } else {
      errors++;
      // R04-005 — L'invio è fallito dopo la rivendicazione: il segno torna all'ultima attività.
      await segnoSenzaEmailPartita(supa, c);
    }
  }

  /**
   * 30/8/2026 (R164) — LA POTATURA DELLE RIGHE GIA' RECUPERATE.
   *
   * Da oggi la riga di un carrello che e' diventato ordine non si cancella
   * piu': si marca, altrimenti la campagna non si puo' misurare. Ma «non si
   * cancella piu'» senza un taglio vuol dire tenere per sempre la spesa di una
   * persona, e non c'e' nessun motivo per farlo. Il tempo che si tiene sta in
   * GIORNI_DI_MEMORIA_CARRELLI: dopo, la misura l'ha gia' letta chi doveva.
   */
  const potate = await potaCarrelliRecuperati(supa);

  return NextResponse.json({ ok: true, sent, skipped, errors, giaPresi, potate, candidates: candidates.length });
});

export const POST = handler;
export const GET = handler;
