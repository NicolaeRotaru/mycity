// L'import resta, ma serve a UNA funzione sola: `validateCouponFromBrowser`,
// che è la strada del browser e il singleton del browser lo vuole per davvero.
// Quello che è sparito è il valore di ripiego su `validateCoupon`, dove il
// singleton finiva dentro un processo server senza che nessuno lo chiedesse.
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase } from './supabase/client';
import { formatPrice } from '@/lib/format';

/**
 * Client Supabase minimale richiesto da validateCoupon. Sia il browser client
 * (`@/lib/supabase/client`) sia il server client (`getServerSupabase()`)
 * soddisfano questa forma, così la stessa validazione gira identica nei due lati.
 *
 * Onda 3 (R11-001, cucitura B) — Era `{ from: (table: string) => any }`: un tipo «qualunque» che
 * lasciava passare anche un client che non sa fare `select`. Adesso è la parte del client vero che
 * serve; le prove passano il loro finto con un cast, come già faceva coupons.test.ts.
 */
type CouponDbClient = Pick<SupabaseClient, 'from'>;

export type Coupon = {
  id: string;
  code: string;
  type: 'PERCENT' | 'FIXED' | 'FREE_SHIPPING';
  value: number;
  min_subtotal: number;
  max_uses: number | null;
  uses_count: number;
  first_order_only: boolean;
  expires_at: string | null;
  active: boolean;
  description: string | null;
};

/**
 * 28/11/2026 (onda3 R07-010, cucitura B: COLL-R07-010) — UNA REGOLA SOLA PER IL CARRELLO E LA CASSA.
 *
 * Il carrello (`check_coupon` nel database, migrazione onda3_R07_1) rifiuta un codice vecchio solo se
 * il VALORE non sta in piedi: una percentuale fuori da 1-100, uno sconto fisso a zero o sotto. La
 * cassa (`validateCoupon`) usava la regola intera del modulo dell'amministrazione, e rifiutava anche
 * una spesa minima negativa, un valore negativo su «spedizione gratuita» o gli usi massimi a zero:
 * il carrello applicava il codice e la cassa poi diceva «Codice non valido». Nessuno di quei tre
 * cambia lo sconto (una spesa minima sotto zero vuol dire nessuna soglia; la spedizione gratuita non
 * usa il valore; con gli usi massimi a zero il codice è «esaurito» per tutti e due). Adesso la cassa
 * guarda quello che guarda il carrello: questa funzione, gemella delle due righe di `check_coupon`.
 * Il modulo dell'amministrazione resta più severo (`erroreNelCoupon`), come i paletti in scrittura.
 */
export function erroreNelValoreDelCoupon(c: { type: string; value: number | string | null }): string | null {
  const valore = Number(c.value);
  if (c.type === 'PERCENT' && !(valore > 0 && valore <= 100)) return 'Una percentuale va da 1 a 100.';
  if (c.type === 'FIXED' && !(valore > 0)) return 'Lo sconto fisso deve essere più di 0 €.';
  return null;
}

/**
 * 28/11/2026 (onda3 R07-010) — UN CODICE CHE NON STA IN PIEDI NON VALE.
 *
 * Il database accettava un codice PERCENT a 150: un cliente con 20 € di spesa si vedeva 30 € di
 * sconto e pagava un centesimo. Adesso i paletti stanno nel database (migrazione onda3_R07_1,
 * sezione ②: una percentuale va da 1 a 100, uno sconto fisso sopra zero, spesa minima e usi
 * massimi sensati), ma valgono per le scritture nuove: un codice storto scritto prima resta nella
 * tabella. Questa regola, la stessa dei paletti, la usa il modulo dell'amministrazione prima di
 * salvare; la cassa (`validateCoupon`) e il carrello (`check_coupon`, stessa migrazione) prima di
 * applicare guardano la sua parte sul valore (`erroreNelValoreDelCoupon`): un codice storto di ieri
 * risponde «Codice non valido» in tutti e due.
 *
 * Restituisce la frase da mostrare all'amministratore, o null se il codice sta in piedi.
 */
export function erroreNelCoupon(c: {
  type: string;
  value: number | string | null;
  min_subtotal?: number | string | null;
  max_uses?: number | string | null;
}): string | null {
  const valore = Number(c.value);
  const delValore = erroreNelValoreDelCoupon(c);
  if (delValore) return delValore;
  if (c.type === 'FREE_SHIPPING' && !(valore >= 0)) return 'Il valore non può essere negativo.';
  if (c.min_subtotal != null && !(Number(c.min_subtotal) >= 0)) return 'La spesa minima non può essere negativa.';
  if (c.max_uses != null && !(Number.isInteger(Number(c.max_uses)) && Number(c.max_uses) >= 1)) {
    return 'Gli usi massimi partono da 1 (vuoto vuol dire senza limite).';
  }
  return null;
}

export type CouponValidation =
  | { ok: true; coupon: Coupon; discount: number; freeShipping: boolean }
  | { ok: false; reason: string };

/**
 * Valida un coupon e ne calcola lo sconto. SICUREZZA: deve essere eseguita
 * lato server prima di addebitare (vedi /api/stripe/checkout). Il valore di
 * sconto NON va mai accettato dal client: si ricalcola sempre qui dal coupon
 * reale. Il parametro `client` consente di passare il server client.
 */
export async function validateCoupon(
  code: string,
  subtotal: number,
  userId: string | null,
  // 22/8/2026 — QUESTO PARAMETRO AVEVA UN VALORE DI RIPIEGO, ED ERA IL CLIENT
  // DEL BROWSER.
  //
  // `import { supabase } from './supabase/client'` è il singleton di un modulo
  // marcato `'use client'`: una variabile condivisa da tutte le richieste che
  // arrivano allo stesso processo Node. Oggi tutte e due le rotte passano il
  // loro client, quindi il ripiego non scattava mai — ma era un innesco armato
  // su una strada dove passano i soldi: chiamare `validateCoupon(code, subtotal,
  // userId)` con tre argomenti era una firma legittima che il compilatore
  // accettava in silenzio, e sarebbe finita su un client anonimo senza sessione.
  //
  // Adesso il quarto argomento è obbligatorio: chi lo dimentica lo scopre dal
  // controllo dei tipi, non da un buono applicato alla persona sbagliata.
  client: CouponDbClient,
  // 5/11/2026 — Col ritiro in negozio non c'è consegna da togliere: il codice
  // «Spedizione gratuita» si accettava e si consumava senza togliere un
  // centesimo. Chi crea l'ordine dice qui se è un ritiro.
  opzioni: { ritiroInNegozio?: boolean } = {},
): Promise<CouponValidation> {
  const trimmed = code.trim().toUpperCase();
  if (!trimmed) return { ok: false, reason: 'Inserisci un codice' };

  const { data: coupon, error } = await client
    .from('coupons')
    .select('*')
    .eq('code', trimmed)
    .eq('active', true)
    .maybeSingle();

  if (error || !coupon) return { ok: false, reason: 'Codice non valido' };
  // onda3 R07-010 — Un codice scritto storto prima dei paletti (150%, 0 €) non si applica. La stessa
  // regola del carrello (`check_coupon`): solo il valore, vedi `erroreNelValoreDelCoupon` (COLL-R07-010).
  if (erroreNelValoreDelCoupon(coupon)) return { ok: false, reason: 'Codice non valido' };

  if (coupon.expires_at && new Date(coupon.expires_at) < new Date()) {
    return { ok: false, reason: 'Codice scaduto' };
  }
  if (coupon.max_uses !== null && coupon.uses_count >= coupon.max_uses) {
    return { ok: false, reason: 'Codice esaurito' };
  }
  if (subtotal < Number(coupon.min_subtotal)) {
    return {
      ok: false,
      reason: `Spesa minima richiesta: ${formatPrice(Number(coupon.min_subtotal))}`,
    };
  }
  if (coupon.first_order_only) {
    if (!userId) return { ok: false, reason: 'Devi accedere per usare questo codice' };
    // 3/9/2026 — «PRIMO ORDINE» NON VUOL DIRE «ESISTE UNA RIGA IN orders».
    //
    // Qui si contavano TUTTE le righe di quell'utente, senza guardare come
    // erano andate a finire. Lunedì Maria ordina con BENVENUTO10, il fornaio
    // rifiuta perché il pane è finito; il sistema le scrive «Il codice sconto
    // BENVENUTO10 torna utilizzabile» e glielo restituisce davvero. Martedì
    // Maria riprova e la cassa risponde «Codice valido solo al primo ordine»:
    // l'ordine annullato contava come primo ordine. Vale anche per l'annullo
    // del cliente e per l'ordine in contanti scaduto dal giro automatico.
    //
    // È il buono di benvenuto, cioè la leva che serve a far fare il primo
    // acquisto: si perdeva proprio al primo intoppo, e dopo una promessa
    // scritta del contrario.
    //
    // Contano solo gli ordini andati a buon fine: fuori gli annullati e quelli
    // col pagamento fallito. Un ordine consegnato e poi RIMBORSATO resta
    // dentro: la merce è arrivata, quel primo acquisto c'è stato — escluderlo
    // aprirebbe la porta a «compro, mi faccio rimborsare, riuso il buono».
    //
    // ⚠️ La stessa regola vive nella funzione `check_coupon` del database, che
    // è quella che risponde al carrello nel browser: la copia gemella è nella
    // migrazione 185 (la 114 contava ancora tutti gli ordini). Le due copie
    // vanno cambiate insieme: la prova
    // tests/unit/il-carrello-conta-il-primo-ordine-come-la-cassa.test.ts
    // diventa rossa se divergono.
    //
    // 5/11/2026 — Due buchi chiusi. 1) Se la lettura degli ordini non
    // risponde, il conteggio valeva null e il codice passava come «primo
    // ordine» a chiunque: adesso, senza risposta, il codice non si accetta.
    // 2) `.neq` è il `<>` di SQL e scarta le righe con lo stato vuoto (NULL):
    // un ordine con lo stato vuoto non contava. Ora lo stato vuoto conta come
    // ordine (è IS DISTINCT FROM). Gemella: migrations/230.
    const { count, error: erroreOrdini } = await client
      .from('orders')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .or('delivery_status.is.null,delivery_status.neq.CANCELED')
      .or('payment_status.is.null,payment_status.neq.FAILED');
    if (erroreOrdini || count == null) {
      return { ok: false, reason: 'Non riesco a controllare i tuoi ordini: riprova tra poco' };
    }
    if (count > 0) {
      return { ok: false, reason: 'Codice valido solo al primo ordine' };
    }
  }

  let discount = 0;
  let freeShipping = false;
  if (coupon.type === 'PERCENT') {
    discount = Math.round(subtotal * (Number(coupon.value) / 100) * 100) / 100;
  } else if (coupon.type === 'FIXED') {
    discount = Math.min(subtotal, Number(coupon.value));
  } else if (coupon.type === 'FREE_SHIPPING') {
    if (opzioni.ritiroInNegozio) {
      return { ok: false, reason: 'Col ritiro in negozio la consegna non si paga: questo codice non serve' };
    }
    freeShipping = true;
  }

  return { ok: true, coupon, discount, freeShipping };
}

/**
 * Valida un codice DAL BROWSER, passando dalla funzione `check_coupon` del
 * database invece di leggere la tabella coupons.
 *
 * Perché non si legge più la tabella: la policy di lettura era `active = true`
 * per tutti, e il ruolo anonimo aveva il permesso di SELECT. Una sola chiamata
 * con la chiave pubblica del browser — che sta nel bundle, quindi la ha
 * chiunque — scaricava l'elenco completo dei codici attivi con valore, soglia
 * minima e scadenza. La funzione risponde solo «vale / non vale» e, se vale,
 * quanto sconto: nessun elenco da sfogliare.
 *
 * I percorsi server (/api/stripe/checkout e /api/orders/cod) continuano a usare
 * validateCoupon con il client di servizio: lì la lettura diretta serve e non è
 * esposta a nessuno.
 */
export async function validateCouponFromBrowser(
  code: string,
  subtotal: number,
): Promise<CouponValidation> {
  const trimmed = code.trim().toUpperCase();
  if (!trimmed) return { ok: false, reason: 'Inserisci un codice' };

  const { data, error } = await supabase.rpc('check_coupon', {
    p_code: trimmed,
    p_subtotal: subtotal,
  });

  if (error || !data) return { ok: false, reason: 'Codice non valido' };

  const res = data as {
    ok: boolean;
    reason?: string;
    discount?: number;
    freeShipping?: boolean;
    coupon?: Partial<Coupon>;
  };

  if (!res.ok || !res.coupon) return { ok: false, reason: res.reason ?? 'Codice non valido' };

  return {
    ok: true,
    // La funzione restituisce i soli campi che servono a mostrare il codice
    // applicato; il calcolo dello sconto resta comunque rifatto lato server
    // prima di addebitare.
    coupon: res.coupon as Coupon,
    discount: Number(res.discount ?? 0),
    freeShipping: Boolean(res.freeShipping),
  };
}
