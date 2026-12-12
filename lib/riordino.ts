'use client';

import { addToCart, clearCart, getCart, type CartItem } from '@/lib/cart';
import { eDiSdg } from '@/lib/products/sdgSeller';
import { sceltaDialog } from '@/components/ConfirmDialog';
import { toast } from 'sonner';

/**
 * «Riordina», in un posto solo.
 *
 * Il difetto (#113). Il pulsante esisteva in quattro punti — dettaglio ordine,
 * elenco ordini, e due volte nella striscia in home — e tutti e quattro
 * facevano la stessa cosa: `clearCart()` e via. Due conseguenze, tutte e due
 * brutte.
 *
 * ① Il carrello veniva svuotato senza chiedere niente. Chi aveva dentro la
 *    spesa della settimana e cliccava «riordina» per curiosità la perdeva:
 *    nessun avviso, nessun modo di tornare indietro.
 * ② Gli articoli rientravano col prezzo del giorno dell'ordine (`unit_price`
 *    storico). Il cliente vedeva il totale vecchio e al momento di pagare ne
 *    trovava un altro — o, se il prezzo era sceso, credeva di pagare di più.
 *
 * Con una funzione sola la conferma non si può dimenticare nel quinto punto.
 */

export type ArticoloDaRiordinare = {
  productId: string;
  name: string;
  quantity: number;
  image?: string;
  sellerId?: string;
  storeName?: string;
  variantId?: string;
  variantLabel?: string;
  /** Prezzo pagato allora: usato solo se il prodotto non è più leggibile. */
  prezzoStorico: number;
};

/**
 * 12/11/2026 (R08-012) — Cosa dice il database dei prodotti di adesso.
 *
 * `nonInVendita`: i prodotti che oggi non si possono comprare. La lettura passa
 * dalle regole del cliente, che vede solo i prodotti «available» dei negozi
 * approvati: un prodotto esaurito, in bozza o tolto dalla vendita NON torna nella
 * risposta. Prima questo silenzio veniva trattato come «rete caduta» e il prodotto
 * entrava nel carrello al prezzo di allora, con «aggiunti al carrello!»: il cliente
 * lo scopriva in cassa. Adesso, se la lettura è riuscita, chi manca non è in
 * vendita; e così chi torna con uno stato diverso da «available» o con la scorta
 * a zero. Solo se la lettura fallisce (errore o rete) `nonInVendita` è null e
 * resta il ripiego dei prezzi storici.
 */
/**
 * 26/11/2026 — `scorte` e `scorteVarianti`: quanti pezzi ci sono adesso, del prodotto e della
 * variante. «Ripeti ordine» rimetteva la quantità di allora anche oltre la scorta, e la fermava
 * solo la cassa. Una scorta che non si legge non c'è nella mappa: niente tetto, come prima.
 */
type ProdottiDiAdesso = {
  prezzi: Map<string, number>;
  nonInVendita: Set<string> | null;
  scorte: Map<string, number>;
  scorteVarianti: Map<string, number>;
};

async function prodottiDiAdesso(ids: string[], idVarianti: string[] = []): Promise<ProdottiDiAdesso> {
  const mappa = new Map<string, number>();
  const scorte = new Map<string, number>();
  const scorteVarianti = new Map<string, number>();
  if (ids.length === 0) return { prezzi: mappa, nonInVendita: new Set(), scorte, scorteVarianti };
  try {
    const { supabase } = await import('@/lib/supabase/client');
    const unici = Array.from(new Set(ids));
    const { data, error } = await supabase.from('products').select('id, price, status, stock').in('id', unici);
    if (error || !Array.isArray(data)) return { prezzi: mappa, nonInVendita: null, scorte, scorteVarianti };
    // 5/11/2026 — Il prezzo di adesso con la stessa regola di carrello e cassa: pieno meno la
    // promozione attiva. Il prezzo storico è già scontato (unit_price), e confrontarlo col pieno
    // faceva dire «un prezzo è cambiato» a ogni prodotto ancora in promozione.
    const { fetchActiveDiscounts, discountedUnitCents } = await import('@/lib/promotions');
    const sconti = await fetchActiveDiscounts(supabase as never, unici).catch(() => new Map<string, number>());
    const righe = data as Array<{ id: string; price: number | string | null; status?: string | null; stock?: number | null }>;
    const nonInVendita = new Set(unici);
    for (const p of righe) {
      const ferma = (p.status != null && p.status !== 'available') || (typeof p.stock === 'number' && p.stock <= 0);
      if (!ferma) nonInVendita.delete(p.id);
      if (typeof p.stock === 'number') scorte.set(p.id, p.stock);
      const n = Number(p.price);
      if (Number.isFinite(n)) mappa.set(p.id, discountedUnitCents(n, sconti.get(p.id) ?? 0) / 100);
    }
    // La scorta di una variante sta nella sua riga (080): quella del prodotto e' la somma.
    const varianti = Array.from(new Set(idVarianti));
    if (varianti.length > 0) {
      const { data: righeVarianti, error: erroreVarianti } = await supabase
        .from('product_variants')
        .select('id, stock')
        .in('id', varianti);
      if (!erroreVarianti && Array.isArray(righeVarianti)) {
        for (const v of righeVarianti as Array<{ id: string; stock?: number | null }>) {
          if (typeof v.stock === 'number') scorteVarianti.set(v.id, v.stock);
        }
      }
    }
    return { prezzi: mappa, nonInVendita, scorte, scorteVarianti };
  } catch {
    /* senza rete si usano i prezzi storici: meglio un riordino che niente */
    return { prezzi: mappa, nonInVendita: null, scorte, scorteVarianti };
  }
}

/**
 * 3/9/2026 — DUE TOCCHI METTEVANO NEL CARRELLO IL DOPPIO DELLA ROBA.
 *
 * Prima di aggiungere, `riordina` va a rileggere i prezzi di adesso sul
 * database: su un telefono lento sono qualche decimo di secondo in cui non si
 * vede succedere niente. Chi tocca una seconda volta — cosa normale quando lo
 * schermo non reagisce — faceva partire un secondo giro, e `addToCart` somma
 * alla quantità già presente. Maria riordinava due focacce e nel carrello ne
 * trovava quattro: per lei è il doppio da pagare, per il fornaio è merce
 * preparata e buttata.
 *
 * La cura non è un pulsante spento per mezzo secondo. Spegnere il pulsante
 * cura il punto in cui si è visto il danno: restavano gli altri tre pulsanti
 * «riordina» del sito, e il quinto che qualcuno aggiungerà domani. La cura è
 * qui, sull'azione: ripetere lo stesso riordino non aggiunge una seconda
 * volta. Il pulsante che si spegne resta — ma come cortesia, non come diga.
 *
 * Due tempi, perché il doppio tocco arriva in due modi:
 * ① il secondo tocco arriva MENTRE il primo sta ancora lavorando;
 * ② il secondo tocco arriva subito DOPO che il primo ha finito (su una rete
 *    veloce il primo giro dura 150 millesimi di secondo: il dito è più lento).
 */

/** Cosa rende «lo stesso riordino» uguale a se stesso: gli articoli e le quantità. */
function improntaDi(articoli: ArticoloDaRiordinare[]): string {
  return articoli
    .map((a) => `${a.productId}|${a.variantId ?? ''}|${a.quantity}`)
    .sort()
    .join(';');
}

/**
 * Per quanto tempo, dopo un riordino riuscito, ripetere lo stesso identico
 * riordino è considerato un dito che ha toccato due volte e non una seconda
 * intenzione.
 *
 * Cinque secondi. Dopo un riordino riuscito la pagina va al carrello: per
 * riordinare davvero una seconda volta lo stesso ordine bisogna tornare
 * indietro alla pagina dell'ordine, e non lo si fa in cinque secondi. Chi
 * vuole comunque il doppio ha lo stepper della quantità, dentro il carrello,
 * dove il totale si vede mentre cambia.
 */
export const FINESTRA_DOPPIO_TOCCO_MS = 5000;

/** Il riordino che sta girando adesso (la sua impronta), o niente. */
let inCorso: string | null = null;
/** L'ultimo riordino andato a buon fine: impronta e quando. */
let ultimoRiuscito: { impronta: string; quando: number } | null = null;

/**
 * Dice se questa richiesta è la ripetizione di un riordino appena fatto.
 * Funzione pura: la decisione si può provare senza toccare il carrello.
 */
export function eUnDoppioTocco(
  impronta: string,
  precedente: { impronta: string; quando: number } | null,
  adesso: number,
  finestraMs: number = FINESTRA_DOPPIO_TOCCO_MS,
): boolean {
  if (!precedente) return false;
  if (precedente.impronta !== impronta) return false;
  const passati = adesso - precedente.quando;
  // Un orologio che va indietro (cambio d'ora, sincronizzazione) darebbe un
  // numero negativo: resta dentro la finestra, che è il lato prudente.
  return passati < finestraMs;
}

/**
 * Rimette nel carrello gli articoli di un ordine.
 * Ritorna quanti articoli sono stati aggiunti (0 = annullato, niente da fare,
 * oppure secondo tocco sullo stesso riordino).
 */
export async function riordina(articoli: ArticoloDaRiordinare[]): Promise<number> {
  const validi = articoli.filter((a) => a.productId && a.name);
  if (validi.length === 0) {
    toast.error('Nessun prodotto di questo ordine è più disponibile.');
    return 0;
  }
  // 5/11/2026 — Chi manca si dice, non si scarta in silenzio.
  const mancanti = articoli.length - validi.length;

  // Il guardiano. Fra il controllo e il segno non c'è nessun `await`: nessun
  // secondo giro può infilarsi in mezzo.
  const impronta = improntaDi(validi);
  if (inCorso === impronta) return 0;
  if (eUnDoppioTocco(impronta, ultimoRiuscito, Date.now())) return 0;
  inCorso = impronta;
  try {
    return await eseguiRiordino(validi, impronta, mancanti);
  } finally {
    inCorso = null;
  }
}

async function eseguiRiordino(validi: ArticoloDaRiordinare[], impronta: string, mancanti = 0): Promise<number> {
  const carrelloAttuale: CartItem[] = getCart();
  let sostituisci = true;

  if (carrelloAttuale.length > 0) {
    // Due strade dette per nome. La conferma non è un «sei sicuro?»: dice cosa
    // succede al carrello che c'è adesso.
    // 5/11/2026 — Tre esiti: chi chiude la domanda (Esc, tocco fuori) non aggiunge niente.
    // Prima la chiusura valeva «Aggiungi» e la spesa vecchia si sommava a quella nel carrello.
    const esito = await sceltaDialog({
      title: 'Hai già qualcosa nel carrello',
      message: `Nel carrello ci sono ${carrelloAttuale.length} ${carrelloAttuale.length === 1 ? 'articolo' : 'articoli'}. Vuoi sostituirli con questo ordine, oppure aggiungerli?`,
      confirmLabel: 'Sostituisci',
      cancelLabel: 'Aggiungi',
    });
    if (esito === 'chiusa') return 0;
    sostituisci = esito === 'conferma';
  }

  const { prezzi, nonInVendita, scorte, scorteVarianti } = await prodottiDiAdesso(
    validi.map((a) => a.productId),
    validi.flatMap((a) => (a.variantId ? [a.variantId] : [])),
  );
  // 26/11/2026 — Quanti pezzi di ogni riga entrano: mai oltre la scorta di adesso (della variante,
  // se c'è), contando quelli della stessa riga che restano nel carrello con «Aggiungi».
  // 27/11/2026 — E quelli già messi dalle righe precedenti di questo stesso riordino: lo stesso
  // prodotto (stessa variante) su due righe, 2+2 pezzi con scorta 3, ne metteva 4. Quando la scorta
  // della variante non si legge vale quella del prodotto, che è di tutte le varianti insieme: allora
  // si contano i pezzi del prodotto, di qualunque variante.
  const giaMessiVariante = new Map<string, number>();
  const giaMessiProdotto = new Map<string, number>();
  const quantiNe = (a: ArticoloDaRiordinare): number => {
    const scortaVariante = a.variantId ? scorteVarianti.get(a.variantId) : undefined;
    const scorta = scortaVariante ?? scorte.get(a.productId);
    if (scorta == null) return a.quantity;
    const stessaVariante = scortaVariante != null;
    const nelCarrello = sostituisci
      ? 0
      : carrelloAttuale
          .filter((c) => c.id === a.productId && (!stessaVariante || (c.variantId ?? null) === (a.variantId ?? null)))
          .reduce((somma, c) => somma + c.quantity, 0);
    const giaMessi = stessaVariante
      ? (giaMessiVariante.get(a.variantId as string) ?? 0)
      : (giaMessiProdotto.get(a.productId) ?? 0);
    return Math.max(0, Math.min(a.quantity, scorta - nelCarrello - giaMessi));
  };
  const segnaMessi = (a: ArticoloDaRiordinare, quanti: number) => {
    if (a.variantId) giaMessiVariante.set(a.variantId, (giaMessiVariante.get(a.variantId) ?? 0) + quanti);
    giaMessiProdotto.set(a.productId, (giaMessiProdotto.get(a.productId) ?? 0) + quanti);
  };
  const variantiFinite = (a: ArticoloDaRiordinare) => !!a.variantId && scorteVarianti.get(a.variantId) === 0;
  // Il carrello si svuota solo se c'è qualcosa da metterci: se tutto l'ordine è finito, la
  // spesa che c'era resta dov'è.
  const daAggiungere = validi.filter(
    (a) => !nonInVendita?.has(a.productId) && !eDiSdg(a.sellerId) && !variantiFinite(a) && quantiNe(a) > 0,
  ).length;
  if (sostituisci && carrelloAttuale.length > 0 && daAggiungere > 0) clearCart();
  let aggiunti = 0;
  let prezziCambiati = 0;
  let finiti = 0;
  let ridotti = 0;

  for (const a of validi) {
    // R08-012 — un prodotto che oggi non è in vendita non entra: si conta fra i «non più disponibili».
    // 24/11/2026 — Un abbonamento di SDG non torna nel carrello (lib/products/sdgSeller.ts): si conta fra i non disponibili.
    // 26/11/2026 — Cosi' anche una variante con la scorta a zero.
    if (nonInVendita?.has(a.productId) || eDiSdg(a.sellerId) || variantiFinite(a)) {
      finiti += 1;
      continue;
    }
    const quanti = quantiNe(a);
    if (quanti < a.quantity) ridotti += 1;
    if (quanti <= 0) continue;
    const adesso = prezzi.get(a.productId);
    // Un prezzo non finito (NaN, Infinity) da una delle due parti non conta come cambiato.
    if (adesso != null && Number.isFinite(adesso) && Number.isFinite(a.prezzoStorico)
      && Math.round(adesso * 100) !== Math.round(a.prezzoStorico * 100)) prezziCambiati += 1;
    addToCart({
      id: a.productId,
      name: a.name,
      price: adesso ?? a.prezzoStorico,
      image: a.image,
      quantity: quanti,
      sellerId: a.sellerId,
      storeName: a.storeName,
      variantId: a.variantId,
      variantLabel: a.variantLabel,
    });
    segnaMessi(a, quanti);
    aggiunti += 1;
  }

  if (aggiunti === 0) {
    toast.error(
      ridotti > 0
        ? 'Nel carrello c\'è già tutta la quantità disponibile di questi prodotti.'
        : 'Nessun prodotto di questo ordine è più disponibile.',
    );
    return 0;
  }

  // Da qui in poi lo stesso riordino, ripetuto subito, non aggiunge di nuovo.
  ultimoRiuscito = { impronta, quando: Date.now() };

  const nonDisponibili = mancanti + finiti;
  const nonPiu = nonDisponibili > 0 ? ` · ${nonDisponibili === 1 ? '1 articolo non è più disponibile' : `${nonDisponibili} articoli non sono più disponibili`}` : '';
  const menoPezzi = ridotti > 0 ? ` · ${ridotti === 1 ? '1 quantità ridotta a quella disponibile' : `${ridotti} quantità ridotte a quelle disponibili`}` : '';
  toast.success(
    (prezziCambiati > 0
      ? `${aggiunti} ${aggiunti === 1 ? 'articolo aggiunto' : 'articoli aggiunti'} · ${prezziCambiati === 1 ? 'un prezzo è cambiato' : `${prezziCambiati} prezzi sono cambiati`} dall'ultima volta`
      : `${aggiunti} ${aggiunti === 1 ? 'articolo aggiunto' : 'articoli aggiunti'} al carrello!`) + nonPiu + menoPezzi,
  );
  return aggiunti;
}
