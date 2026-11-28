'use client';

// 30/8/2026 (R164) — la copia sul server sta in un file suo: prima era privata
// qui dentro e nessuna prova poteva guardarla lavorare.
import { syncAbandonedCart } from '@/lib/cart-sync';
import { eServizio } from '@/lib/products/servizio';
import { eDiSdg } from '@/lib/products/sdgSeller';

export type CartItem = {
  id: string;
  name: string;
  price: number;
  quantity: number;
  image?: string;
  sellerId?: string;
  storeName?: string;
  /** Variante scelta (taglia/colore…): identifica la riga insieme a `id`. */
  variantId?: string;
  variantLabel?: string;
};

/** Due righe sono lo stesso articolo solo se coincidono prodotto E variante. */
const sameLine = (a: { id: string; variantId?: string }, b: { id: string; variantId?: string }) =>
  a.id === b.id && (a.variantId ?? null) === (b.variantId ?? null);

const KEY = 'cart';

/**
 * FONDERE DUE CARRELLI, NON SOSTITUIRNE UNO.
 *
 * 27/8/2026 (R092) — al momento dell'accesso il carrello del cloud prendeva il posto di quello nel
 * browser: `saveCart(cloudItems)`, sostituzione integrale, mentre in testa a
 * `components/CartCrossDeviceSync.tsx` c'era scritto «Strategia merge». Chi aveva riempito il
 * carrello sul telefono e poi accedeva dal computer perdeva la sua spesa in silenzio, e la perdita
 * è definitiva: nessuno può accorgersene, perché nessuno ricorda cosa c'era dentro.
 *
 * La regola è una sola: si tengono tutte e due, e per la stessa riga — stesso prodotto E stessa
 * variante, come dice `sameLine` — vale la quantità più alta, mai la somma (sommare farebbe
 * comparire sei pezzi a chi ne aveva scelti tre di qua e tre di là). I dati descrittivi li porta il
 * carrello passato per secondo, che è il più recente.
 */
export const fondiCarrelli = (locale: CartItem[], cloud: CartItem[]): CartItem[] => {
  const fuso: CartItem[] = locale.map((r) => ({ ...r }));
  for (const daCloud of cloud) {
    const gia = fuso.find((r) => sameLine(r, daCloud));
    if (gia) {
      Object.assign(gia, daCloud, { quantity: Math.max(gia.quantity, daCloud.quantity) });
    } else {
      fuso.push({ ...daCloud });
    }
  }
  for (const r of fuso) r.quantity = Math.min(Math.max(1, r.quantity), MAX_PEZZI_PER_ARTICOLO);
  return fuso;
};

/** Una riga del carrello com'era all'ultimo allineamento col cloud: solo quello che serve a confrontare. */
export type RigaDellaBase = { id: string; variantId?: string; quantity: number };

/**
 * 28/11/2026 (onda 3, R19-008) — FONDERE SAPENDO DA DOVE SI È PARTITI.
 *
 * `fondiCarrelli` non sa com'era il carrello prima: una riga che c'è da una parte sola può essere
 * «aggiunta qui» o «tolta là», e lei la tiene sempre. Così, quando tutti e due i dispositivi erano
 * cambiati dall'ultimo allineamento, la torta tolta dal telefono (o la spesa appena pagata, tolta dal
 * server) tornava dal computer che intanto aveva aggiunto il latte.
 *
 * Qui si confronta ogni riga con la sua quantità all'ultimo allineamento (`base`, il carrello che
 * locale e cloud avevano uguale), senza orologi:
 *  · cambiata solo da una parte → vale quella parte (anche se l'ha tolta, anche se l'ha abbassata);
 *  · cambiata da tutte e due → la quantità più alta, come prima: un cambio voluto non si perde mai;
 *  · una riga nuova (non c'era nella base) resta sempre, da qualunque parte arrivi.
 * I dati descrittivi li porta il cloud, come in `fondiCarrelli`.
 */
export const fondiDaUnaBase = (base: RigaDellaBase[], locale: CartItem[], cloud: CartItem[]): CartItem[] => {
  const quantitaDi = (righe: Array<{ id: string; variantId?: string; quantity: number }>, r: { id: string; variantId?: string }) =>
    righe.find((x) => sameLine(x, r))?.quantity ?? 0;
  const decidi = (l: CartItem | undefined, c: CartItem | undefined): CartItem | null => {
    const riga = (l ?? c)!;
    const b = quantitaDi(base, riga);
    const ql = l?.quantity ?? 0;
    const qc = c?.quantity ?? 0;
    const q = ql === b ? qc : qc === b ? ql : Math.max(ql, qc);
    if (q < 1) return null;
    return { ...(l ?? {}), ...(c ?? {}), quantity: Math.min(q, MAX_PEZZI_PER_ARTICOLO) } as CartItem;
  };
  const fuso: CartItem[] = [];
  for (const l of locale) {
    const r = decidi(l, cloud.find((c) => sameLine(c, l)));
    if (r) fuso.push(r);
  }
  for (const c of cloud) {
    if (locale.some((l) => sameLine(l, c))) continue;
    const r = decidi(undefined, c);
    if (r) fuso.push(r);
  }
  return fuso;
};


/**
 * 22/8/2026 — IL CARRELLO NON AVEVA UN TETTO, IL SERVER SÌ.
 *
 * Le rotte di ordine rifiutano le quantità sopra 99 (`z.number().max(99)`), e
 * fanno bene. Ma il carrello lasciava salire quanto si voleva: si arrivava a
 * cento pezzi, si compilava l'indirizzo, si premeva «Ordina» — e si leggeva un
 * errore di validazione che non nomina nemmeno l'articolo.
 *
 * Il limite adesso sta dove si sceglie la quantità, ed è lo stesso numero.
 */
export const MAX_PEZZI_PER_ARTICOLO = 99;
// Timestamp dell'ultima modifica LOCALE del carrello. Condiviso con
// CartCrossDeviceSync: il merge cloud↔locale usa "il più recente vince", quindi
// ogni mutazione locale (aggiunta/rimozione/svuota) deve avanzare questo orologio,
// altrimenti un carrello cloud stale può "resuscitare" item rimossi al login.
export const CART_UPDATED_AT_KEY = 'cart_updated_at';

// R17-009 — L'orologio avanza SEMPRE a ogni modifica, anche nello stesso millesimo o con l'ora del
// telefono tornata indietro: la sincronizzazione decide «il locale è cambiato dopo l'allineamento»
// confrontando questo numero, e un cambio che non lo fa avanzare verrebbe coperto dal cloud.
const bumpUpdatedAt = () => {
  if (typeof window === 'undefined') return;
  try {
    const prima = Number(localStorage.getItem(CART_UPDATED_AT_KEY)) || 0;
    localStorage.setItem(CART_UPDATED_AT_KEY, String(Math.max(Date.now(), prima + 1)));
  } catch { /* noop */ }
};

export const getCart = (): CartItem[] => {
  if (typeof window === 'undefined') return [];
  try {
    const letto = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    // 22/8/2026 — se il valore salvato non è un elenco, il carrello viene
    // restituito com'è e il primo `.map()` esplode in faccia alla persona. Può
    // succedere per un salvataggio a metà, o per un'altra scheda che ha scritto
    // sotto la stessa chiave.
    return Array.isArray(letto) ? letto : [];
  } catch {
    return [];
  }
};

/**
 * 22/8/2026 — «AGGIUNGI AL CARRELLO» POTEVA NON FARE NIENTE, IN SILENZIO.
 *
 * `localStorage.setItem` non è una scrittura che riesce sempre: lancia se lo
 * spazio del browser è pieno, e in navigazione privata su alcuni browser lancia
 * comunque. Qui non era protetta, quindi l'eccezione risaliva fino a chi aveva
 * premuto il pulsante: nessun prodotto aggiunto, nessun messaggio, niente.
 *
 * Il carrello resta comunque in memoria per questa visita — l'evento parte lo
 * stesso — ma la persona deve sapere che al prossimo giro non lo ritrova.
 */
export type EsitoSalvataggio = { salvato: boolean; motivo?: string };

let ultimoAvviso = 0;

/**
 * 5/11/2026 — `dallAltroDispositivo`: il carrello arriva dalla copia sul server (CartCrossDeviceSync),
 * non da un gesto di chi compra. Non si riscrive la riga del carrello abbandonato: prima ogni
 * apertura su un altro dispositivo azzerava «email di recupero già mandata», e il giro notturno
 * mandava una seconda email per lo stesso carrello.
 */
export const saveCart = (items: CartItem[], opzioni: { dallAltroDispositivo?: boolean } = {}): EsitoSalvataggio => {
  if (typeof window === 'undefined') return { salvato: false };

  let salvato = true;
  let motivo: string | undefined;
  try {
    localStorage.setItem(KEY, JSON.stringify(items));
  } catch (e) {
    salvato = false;
    motivo =
      'Il browser non riesce a salvare il carrello. Libera spazio, oppure esci dalla navigazione privata: adesso funziona, ma alla prossima visita non lo ritrovi.';
    // Una volta ogni cinque minuti: chi aggiunge dieci prodotti non merita
    // dieci avvisi identici.
    const ora = Date.now();
    if (ora - ultimoAvviso > 5 * 60_000) {
      ultimoAvviso = ora;
      window.dispatchEvent(new CustomEvent('cart:non-salvato', { detail: { motivo, errore: e } }));
    }
  }

  bumpUpdatedAt();
  window.dispatchEvent(new Event('cart:updated'));
  if (!opzioni.dallAltroDispositivo) void syncAbandonedCart(items, { totale: cartTotal(items) });
  return { salvato, motivo };
};

/** Dice che il tetto è scattato, con il nome dell'articolo. */
function avvisaTetto(nome?: string) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent('cart:tetto-raggiunto', {
      detail: {
        motivo: `Massimo ${MAX_PEZZI_PER_ARTICOLO} pezzi${nome ? ` di «${nome}»` : ''} per ordine. Per una quantità più grande scrivi direttamente al negozio: te la prepara.`,
      },
    }),
  );
}

export const addToCart = (
  itemConTipo: Omit<CartItem, 'quantity'> & { quantity?: number; tipo?: string | null },
) => {
  // 24/11/2026 — Gli abbonamenti di SDG Agenzia non entrano nel carrello: si attivano dal
  // preventivo (lib/products/sdgSeller.ts). Anche le casse li rifiutano, sul server.
  // 27/11/2026 — Nemmeno un servizio, quando chi chiama sa che lo è: si prenota scrivendo al
  // negozio (lib/products/servizio.ts). Il `tipo` non si salva nella riga del carrello.
  const { tipo, ...item } = itemConTipo;
  if (eDiSdg(item.sellerId) || eServizio({ tipo })) return;
  const cart = getCart();
  const existing = cart.find((c) => sameLine(c, item));
  const qty = item.quantity ?? 1;
  /**
   * 30/8/2026 (R167) — SI DICHIARAVA LA QUANTITA' CHIESTA, NON QUELLA ENTRATA.
   *
   * Quando scatta il tetto per articolo le due cose non coincidono: chi ne
   * chiede venti con tetto a dieci ne mette dentro dieci, chi ne ha gia' otto e
   * ne aggiunge cinque ne mette dentro due. L'evento partiva col numero
   * CHIESTO, e su GA4 il valore e' prezzo x quantita': il valore del carrello
   * risultava piu' alto del vero e l'imbuto «aggiunto al carrello → acquisto»
   * sembrava peggiore di com'era. `updateQuantity`, venti righe piu' sotto,
   * faceva gia' la cosa giusta mandando la differenza reale.
   */
  let entrati: number;
  if (existing) {
    const prima = existing.quantity;
    const voluta = prima + qty;
    existing.quantity = Math.min(voluta, MAX_PEZZI_PER_ARTICOLO);
    entrati = existing.quantity - prima;
    if (voluta > MAX_PEZZI_PER_ARTICOLO) avvisaTetto(item.name);
  } else {
    const messi = Math.min(qty, MAX_PEZZI_PER_ARTICOLO);
    cart.push({ ...item, quantity: messi });
    entrati = messi;
    if (qty > MAX_PEZZI_PER_ARTICOLO) avvisaTetto(item.name);
  }
  saveCart(cart);
  // Carrello gia' al tetto: non e' entrato niente, e un evento da zero pezzi
  // direbbe solo il falso.
  if (entrati <= 0) return;
  // Tracking unificato (PostHog + GA4) via façade lib/analytics/events.
  // Fire-and-forget; no-op senza consenso analytics.
  import('@/lib/analytics/events')
    .then((m) => m.trackAddToCart(item.id, entrati, Math.round(item.price * 100), { name: item.name, storeName: item.storeName }))
    .catch(() => {});
};

/**
 * Rimuove dal carrello. Con `variantId` rimuove SOLO quella riga; senza, rimuove
 * tutte le righe del prodotto (utile per gli articoli non più disponibili).
 */
export const removeFromCart = (id: string, variantId?: string) => {
  const prima = getCart();
  const tolte = prima.filter((c) =>
    variantId === undefined ? c.id === id : sameLine(c, { id, variantId }),
  );
  saveCart(
    prima.filter((c) =>
      variantId === undefined ? c.id !== id : !sameLine(c, { id, variantId }),
    ),
  );
  // #226 — La rimozione porta quantita' e prezzo, come l'aggiunta. Prima
  // viaggiava nuda: su GA4 il valore tolto dal carrello era sempre zero.
  //
  // 6/9/2026 — E PRIMA MANDAVA IL PREZZO DELLA PRIMA RIGA PER TUTTE.
  //
  // Senza variante questa funzione toglie TUTTE le righe del prodotto, ma
  // l'evento era uno solo: la quantita' era la somma di tutte le righe e il
  // prezzo quello della prima tolta. Due varianti a prezzo diverso — 3 pezzi
  // da 4 € e 2 da 6 € — facevano 5 x 4 = 20 € invece di 24 €, e il valore
  // netto del carrello su GA4 non tornava. Ogni riga tolta manda il suo:
  // la sua quantita' e il suo prezzo.
  if (tolte.length === 0) return;
  import('@/lib/analytics/events')
    .then((m) => {
      for (const riga of tolte) {
        m.trackRemoveFromCart(id, riga.quantity, Math.round(riga.price * 100), { name: riga.name, storeName: riga.storeName });
      }
    })
    .catch(() => {});
};

/**
 * Toglie SOLO la riga senza variante di un prodotto, lasciando intatte le sue righe con variante.
 *
 * ⚠️ PERCHÉ NON BASTA `removeFromCart(id)`. Quella, senza variante, toglie TUTTE le righe di quel
 * prodotto. Serve qui perché il caso da riparare è una riga rotta — un articolo con varianti finito
 * nel carrello senza sceglierne una, aggiunto dal «+» di una vetrina. Chi ha anche la riga giusta,
 * con la taglia scelta, non deve perderla per riparare quella rotta.
 *
 * `undefined` e la stringa vuota sono la stessa cosa qui: «variante non scelta».
 */
export const rimuoviRigaSenzaVariante = (id: string) => {
  const senzaVariante = (c: CartItem) => c.id === id && !c.variantId;
  const prima = getCart();
  const tolte = prima.filter(senzaVariante);
  if (tolte.length === 0) return;
  saveCart(prima.filter((c) => !senzaVariante(c)));
  const qta = tolte.reduce((s, r) => s + r.quantity, 0);
  const riga = tolte[0];
  import('@/lib/analytics/events')
    .then((m) => m.trackRemoveFromCart(id, qta, Math.round(riga.price * 100), { name: riga.name, storeName: riga.storeName }))
    .catch(() => {});
};

export const updateQuantity = (id: string, quantity: number, variantId?: string) => {
  if (quantity < 1) return removeFromCart(id, variantId);
  const prima = getCart();
  const riga = prima.find((c) => sameLine(c, { id, variantId }));
  // 22/8/2026 — il tetto vale anche qui: prima si poteva scrivere la quantità
  // a mano e superarlo comunque.
  const voluta = quantity;
  quantity = Math.min(quantity, MAX_PEZZI_PER_ARTICOLO);
  if (voluta > MAX_PEZZI_PER_ARTICOLO) avvisaTetto(riga?.name);
  const delta = quantity - (riga?.quantity ?? 0);
  saveCart(prima.map((c) => (sameLine(c, { id, variantId }) ? { ...c, quantity } : c)));
  // #226 — Il cambio di quantita' non si vedeva affatto: nei numeri un
  // carrello portato da 1 a 6 pezzi era identico a uno lasciato a 1. Si emette
  // la differenza, che e' la convenzione GA4.
  if (!riga || delta === 0) return;
  const cents = Math.round(riga.price * 100);
  const meta = { name: riga.name, storeName: riga.storeName };
  import('@/lib/analytics/events')
    .then((m) => (delta > 0
      ? m.trackAddToCart(id, delta, cents, meta)
      : m.trackRemoveFromCart(id, -delta, cents, meta)))
    .catch(() => {});
};

/**
 * 30/8/2026 (R164) — SVUOTARE PERCHE HAI COMPRATO NON E SVUOTARE E BASTA.
 *
 * Qui si cancellava sempre la copia sul server, anche a ordine appena fatto: il
 * carrello recuperato spariva nell'istante in cui diventava una notizia, e la
 * colonna `recovered` di `abandoned_carts` non la scriveva nessuno. Chi chiude
 * il carrello DOPO un ordine lo dica, cosi' la riga si marca invece di sparire
 * e la campagna di recupero si puo' finalmente misurare.
 */
export const clearCart = (opzioni: { dopoUnOrdine?: boolean } = {}) => {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(KEY);
  bumpUpdatedAt();
  window.dispatchEvent(new Event('cart:updated'));
  void syncAbandonedCart([], { totale: 0, dopoUnOrdine: opzioni.dopoUnOrdine });
};

export const cartTotal = (items?: CartItem[]) =>
  (items ?? getCart()).reduce((sum, item) => sum + item.price * item.quantity, 0);

export const cartCount = (items?: CartItem[]) =>
  (items ?? getCart()).reduce((sum, item) => sum + item.quantity, 0);

