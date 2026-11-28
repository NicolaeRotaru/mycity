/**
 * LE REGOLE DEL RIMBORSO, IN UN POSTO SOLO.
 *
 * Tre domande che prima avevano una risposta diversa a seconda di chi la
 * faceva — la funzione dei rimborsi, la rotta dei reclami, le rotte dei resi —
 * e che qui ne hanno una sola, eseguibile da una prova:
 *
 *  ① QUANTO si puo' restituire su un ordine (R84).
 *  ② IN CHE MODO torna il rimborso di chi ha pagato in contanti (R71).
 *  ③ COSA resta dovuto al negozio dopo un reclamo chiuso col rimborso (R76).
 *
 * Funzioni pure: niente database, niente rete. Chi muove i soldi le chiama.
 */

import { formatPriceFromCents } from '@/lib/format';
import { recessoAperto, ultimoGiornoDelRecesso } from '@/lib/ordini/termine-del-recesso';

/**
 * Come torna il rimborso al cliente. «misto» e' l'ordine in contanti pagato in
 * parte col credito MyCity: la parte del credito torna credito, quella dei
 * contanti va col bonifico.
 */
export type ModoDelRimborso = 'carta' | 'credito' | 'bonifico' | 'misto';

/** Quello che serve sapere di un ordine per decidere un rimborso. */
export interface OrdineDaRimborsare {
  stripe_payment_intent?: string | null;
  payment_method?: string | null;
  /** Lordo di vendita in centesimi, PRIMA dello scomputo del credito (migrazione 124). */
  gross_total_cents?: number | null;
  /** Cassa attesa in euro, DOPO lo scomputo del credito. */
  total_price?: number | string | null;
  /** Credito MyCity speso sull'ordine, in centesimi. */
  wallet_applied_cents?: number | null;
  refunded_amount_cents?: number | null;
  cash_confirmed_at?: string | null;
  payment_status?: string | null;
  delivery_status?: string | null;
}

/**
 * Il lordo dell'ordine in centesimi: la colonna della 124, o il totale per gli
 * ordini nati prima. E' anche il tetto che il database mette ai rimborsi
 * (`accumula_rimborso`, con lo stesso ripiego): i due conti devono coincidere,
 * altrimenti «rimborsato per intero» vuol dire due cose diverse.
 */
export function lordoDellOrdine(ordine: OrdineDaRimborsare): number {
  if (ordine.gross_total_cents != null) return Math.max(0, Math.round(Number(ordine.gross_total_cents)));
  return Math.max(0, Math.round(Number(ordine.total_price ?? 0) * 100));
}

/** Pagato alla consegna: nessun pagamento con carta dietro, metodo «cod». */
export function pagatoInContanti(ordine: OrdineDaRimborsare): boolean {
  return !ordine.stripe_payment_intent && ordine.payment_method === 'cod';
}

/**
 * C'e' una parte pagata in contanti? Solo allora un rimborso diventa un bonifico:
 * un ordine pagato tutto col credito MyCity torna credito, e il modulo di reso
 * non deve dire che arriva un bonifico.
 */
export function haUnaParteInContanti(ordine: OrdineDaRimborsare): boolean {
  return pagatoInContanti(ordine) && Number(ordine.total_price ?? 0) > 0;
}

/**
 * I contanti sono passati di mano?
 *
 * Due fatti lo dicono, e restano scritti sull'ordine anche dopo un rimborso:
 *  · il fattorino che conferma l'incasso (`/api/rider/cash-confirm` scrive
 *    `cash_confirmed_at` e `PAID`), o chi registra l'incasso al posto suo;
 *  · la consegna stessa. «Pagamento alla consegna» vuol dire questo: l'ordine
 *    diventa consegnato col codice a sei cifre che il cliente da' a mano al
 *    fattorino (`verify_delivery_code`), o al negoziante sul ritiro al banco
 *    (`confirm_pickup_by_seller`, 124, che scrive anche `PAID`). La conferma
 *    dell'incasso nell'app del fattorino puo' arrivare dopo, o dimenticarsi:
 *    tenerla come unica prova avrebbe lasciato senza rimborso un cliente che
 *    ha pagato.
 * `PAID` resta come terzo segno, per chi lo scrive senza gli altri due.
 *
 * Collaudo del 15/10 — QUI C'ERANO ANCHE `PARTIALLY_REFUNDED` E `REFUNDED`,
 * con la frase «un ordine gia' rimborsato in parte era pagato per forza». Non
 * era vero: fino a questo lotto `refundOrder` rimborsava anche ordini mai
 * incassati (il difetto R84 stesso), e il rimborso del solo credito su un
 * ordine fermo lo lasciava PARTIALLY_REFUNDED. Da quel momento l'ordine
 * risultava «incassato»: il pannello dei reclami lo mostrava cosi', e un
 * secondo reclamo restituiva contanti che nessuno aveva mai dato. Lo stato del
 * pagamento dopo un rimborso dice cosa e' TORNATO, non cosa era ARRIVATO.
 *
 * Quello che resta fuori e' il caso di R84: l'ordine mai consegnato — fermo per
 * strada, annullato — su cui nessuno ha incassato niente.
 */
export function contantiIncassati(ordine: OrdineDaRimborsare): boolean {
  if (ordine.cash_confirmed_at) return true;
  if (ordine.delivery_status === 'DELIVERED') return true;
  return ordine.payment_status === 'PAID';
}

export type Rimborsabile =
  | { massimoCents: number; perche: 'ok' }
  | { massimoCents: 0; perche: 'gia-rimborsato' | 'nessun-incasso' };

/**
 * ① QUANTO SI PUO' RESTITUIRE (R84).
 *
 * Sulla carta: il lordo meno quello che e' gia' tornato indietro. Sui contanti
 * c'e' una domanda in piu', che prima nessuno faceva: i soldi sono arrivati?
 *
 * Il caso vero: un ordine in contanti da 24 € non viene consegnato, il cliente
 * apre un reclamo, l'amministratore lo chiude a suo favore scrivendo 24 nel
 * campo rimborso. Nessuno aveva incassato niente, e il cliente riceveva 24 € di
 * credito MyCity spendibile. Soldi nati dal nulla, che la cassa non vedeva.
 *
 * Adesso si restituisce solo quello che il cliente ha dato davvero, e solo su
 * un ordine che si e' concluso con l'incasso:
 *  · i contanti, se il fattorino o il negozio li hanno incassati;
 *  · il credito MyCity speso sull'ordine, se l'ordine e' stato incassato e NON
 *    e' stato annullato.
 *
 * Collaudo del 15/10 — IL CREDITO DI UN ORDINE FERMO LO RESTITUISCE L'ANNULLO,
 * E SOLO LUI. Prima qui il credito speso contava anche su un ordine fermo non
 * ancora annullato. Due mosse normali di un amministratore onesto bastavano a
 * crearlo dal nulla: chiudere il reclamo con l'importo massimo che il pannello
 * mostrava (il credito), poi annullare l'ordine fermo. L'annullo
 * (`lib/ordini/annulla.ts`, il rifiuto del negozio, il giro degli ordini fermi)
 * restituisce `wallet_applied_cents` senza sapere del reclamo: 10 € spesi, 20 €
 * tornati. Su un ordine che non si e' concluso i soldi del cliente stanno
 * ancora tutti sull'ordine, e la strada per ridarglieli e' una sola:
 * annullarlo. Cosi' il credito torna una volta, da qualunque parte si cominci.
 */
/**
 * Quello che il cliente di un ordine in contanti ha dato davvero, diviso per
 * mezzo: il credito MyCity speso e i contanti — tutti e due solo se l'ordine e'
 * stato incassato, e il credito solo se l'annullo non l'ha gia' restituito.
 *
 * Credito e contanti si leggono dall'ordine (`wallet_applied_cents`,
 * `total_price`). Senza la colonna del lordo (124) il lordo e' la sola cassa, e
 * scalarci sopra il credito avrebbe scambiato i contanti per credito: su 30 € in
 * contanti e 20 di credito, un rimborso di 30 € diventava 20 di credito e 10
 * col bonifico, invece di 12 e 18 come con la 124.
 */
export function versatoInContanti(ordine: OrdineDaRimborsare): { creditoCents: number; contantiCents: number } {
  const lordo = lordoDellOrdine(ordine);
  const walletSpeso = Math.max(0, Math.round(Number(ordine.wallet_applied_cents ?? 0)));
  const conLordo = ordine.gross_total_cents != null;
  const credito = conLordo ? Math.min(lordo, walletSpeso) : walletSpeso;
  const contanti = conLordo ? lordo - credito : Math.max(0, Math.round(Number(ordine.total_price ?? 0) * 100));
  const incassato = contantiIncassati(ordine);
  const annullato = ordine.delivery_status === 'CANCELED';
  return {
    creditoCents: incassato && !annullato ? credito : 0,
    contantiCents: incassato ? contanti : 0,
  };
}

export function quantoSiPuoRestituire(ordine: OrdineDaRimborsare): Rimborsabile {
  const lordo = lordoDellOrdine(ordine);
  const giaRimborsato = Math.max(0, Math.round(Number(ordine.refunded_amount_cents ?? 0)));

  let versato = lordo;
  if (pagatoInContanti(ordine)) {
    const { creditoCents, contantiCents } = versatoInContanti(ordine);
    // Mai oltre il lordo: e' il tetto che il database mette ai rimborsi.
    versato = Math.min(lordo, creditoCents + contantiCents);
    if (versato === 0) return { massimoCents: 0, perche: 'nessun-incasso' };
  }

  const residuo = Math.max(0, versato - giaRimborsato);
  if (residuo === 0) return { massimoCents: 0, perche: 'gia-rimborsato' };
  return { massimoCents: residuo, perche: 'ok' };
}

/** Il motivo, in parole che chi decide capisce, per cui non resta niente da restituire. */
export function motivoNienteDaRestituire(perche: 'gia-rimborsato' | 'nessun-incasso'): string {
  if (perche === 'nessun-incasso') {
    return (
      "Su questo ordine in contanti non è stato incassato niente: non c'è un pagamento da restituire. " +
      "Se l'ordine non è arrivato, annullalo: l'annullo restituisce da solo, una volta sola, il credito MyCity eventualmente usato."
    );
  }
  return 'Questo ordine è già stato rimborsato per intero: non resta niente da restituire.';
}

/**
 * ② IN CHE MODO TORNA IL RIMBORSO (R71).
 *
 * L'articolo 56 del Codice del Consumo vuole il rimborso con lo stesso mezzo
 * usato per pagare, salvo che il cliente abbia «espressamente convenuto
 * altrimenti».
 *
 *  · Carta → sulla carta.
 *  · I contanti tornano sempre col bonifico, fatto a mano da chi amministra
 *    (decisione di Nicola del 17/10/2026): mai credito MyCity al posto dei soldi,
 *    da nessuna strada, e nessuna scelta da chiedere al cliente.
 *  · Il credito MyCity speso sull'ordine torna credito: e' il suo stesso mezzo.
 *    Mandarlo col bonifico trasformerebbe in soldi veri un credito che magari
 *    era un premio (punti, inviti): su 50 € pagati con 20 di credito regalato e
 *    30 in contanti, il cliente riceverebbe 50 € in soldi avendone dati 30.
 *
 * Su un ordine pagato in parte col credito il rimborso si divide in proporzione
 * a quello che il cliente ha dato con ciascun mezzo. Ordine da 50 €: 20 di
 * credito e 30 in contanti incassati. Rimborso di 10 € → 4 di credito e 6 col
 * bonifico; rimborso di 30 € → 12 di credito e 18 col bonifico.
 */
export type TipoDiPagamento = 'carta' | 'contanti';

/** Carta, contanti, oppure `null`: un ordine che non si rimborsa in nessun modo. */
export function tipoDiPagamento(ordine: OrdineDaRimborsare): TipoDiPagamento | null {
  if (ordine.stripe_payment_intent) return 'carta';
  if (ordine.payment_method === 'cod') return 'contanti';
  return null;
}

export interface RipartoDelRimborso {
  modo: ModoDelRimborso;
  /** Va sulla carta (solo ordini con carta). */
  cartaCents: number;
  /** Torna come credito MyCity, accreditato subito. */
  creditoCents: number;
  /** Va pagato col bonifico, a mano, da chi amministra. */
  bonificoCents: number;
}

export function ripartoDelRimborso(ordine: OrdineDaRimborsare, importoCents: number): RipartoDelRimborso | null {
  const tipo = tipoDiPagamento(ordine);
  if (!tipo) return null;
  const importo = Math.max(0, Math.round(importoCents));
  if (tipo === 'carta') {
    return { modo: 'carta', cartaCents: importo, creditoCents: 0, bonificoCents: 0 };
  }

  const { creditoCents: creditoVersato, contantiCents } = versatoInContanti(ordine);
  const versato = creditoVersato + contantiCents;
  const creditoCents = versato > 0 ? Math.round((importo * creditoVersato) / versato) : 0;
  const bonificoCents = importo - creditoCents;
  const modo: ModoDelRimborso = bonificoCents === 0 ? 'credito' : creditoCents === 0 ? 'bonifico' : 'misto';
  return { modo, cartaCents: 0, creditoCents, bonificoCents };
}

/**
 * Collaudo del 15/10, terzo giro — CHI DECIDE UN RECLAMO VEDE LA DIVISIONE PRIMA.
 *
 * Su un ordine da 50 € (20 di credito MyCity, 30 in contanti) chi amministra
 * scrive 30 € pensando ai contanti. `ripartoDelRimborso` li divide in
 * proporzione: 12 € tornano come credito e 18 € col bonifico. Il pannello lo
 * diceva solo dopo, nell'avviso del bonifico da fare. Qui si calcola con la
 * stessa regola della rotta dei reclami.
 * Restituisce la frase, o `null` quando non c'e' niente da dividere.
 *
 * Riesame del 16/10, quarto giro — OLTRE IL MASSIMO NON SI DIVIDE NIENTE.
 * Qui la cifra si tagliava al rimborsabile e si descriveva la divisione del
 * taglio: con 10 € rimborsabili e 30 scritti, la frase diceva «Di 10,00 €, 4,00
 * tornano come credito…», mentre la rotta dei reclami (resolve) rifiuta con un
 * errore qualunque cifra sopra il massimo. Chi decide leggeva la descrizione di
 * un rimborso che non sarebbe partito. Adesso, sopra il massimo, la frase dice
 * questo e basta — per qualunque ordine, come la rotta. Sotto il massimo, la
 * divisione resta quella che `refundOrder` usera'.
 */
export function comeSiDivideIlReclamo(ordine: OrdineDaRimborsare, importoCents: number): string | null {
  const importo = Math.round(importoCents);
  if (!(importo > 0)) return null;
  const rimborsabile = quantoSiPuoRestituire(ordine);
  // Niente da restituire: il riquadro sopra il campo lo dice gia' (`pagamentoPerChiDecide`).
  if (rimborsabile.perche !== 'ok') return null;
  if (importo > rimborsabile.massimoCents) {
    return (
      `Supera il rimborsabile: al massimo ${formatPriceFromCents(rimborsabile.massimoCents)}. ` +
      'Con questa cifra il reclamo non si chiude.'
    );
  }
  const riparto = ripartoDelRimborso(ordine, importo);
  if (!riparto || riparto.modo !== 'misto') return null;
  return (
    `Di ${formatPriceFromCents(importo)}, ${formatPriceFromCents(riparto.creditoCents)} tornano come credito MyCity ` +
    `(la parte pagata col credito) e ${formatPriceFromCents(riparto.bonificoCents)} col bonifico.`
  );
}

/**
 * ③ COSA SCRIVERE SULL'ORDINE QUANDO SI CHIUDE UN RECLAMO (R76).
 *
 * 'LOST' toglie l'ordine dal giro dei bonifici al negozio PER SEMPRE: nessuna
 * strada lo riporta indietro. Si scrive solo se il cliente e' stato rimborsato
 * dell'intero ordine, e il verdetto «intero» lo da' chi ha mosso i soldi
 * (`refundOrder`, sul lordo), non un secondo conto fatto qui su un'altra base.
 *
 * Prima la rotta lo ricalcolava su `total_price`, che e' la cassa DOPO il
 * credito: su un ordine da 50 € pagato 20 di credito e 30 in contanti, un
 * rimborso dei 30 € di contanti era «parziale» per i soldi e «integrale» per il
 * reclamo. Il negozio perdeva i 18 € che gli restavano, senza avviso.
 */
export function statoDelReclamoSullOrdine(esito: {
  rimborsoEmesso: boolean;
  rimborsoPieno: boolean;
}): 'LOST' | 'RESOLVED' {
  return esito.rimborsoEmesso && esito.rimborsoPieno ? 'LOST' : 'RESOLVED';
}

/**
 * R84 — QUELLO CHE CHI DECIDE UN RECLAMO DEVE VEDERE PRIMA DI SCRIVERE UN IMPORTO.
 *
 * Il pannello dei reclami aveva solo un campo libero «Rimborso (€)»: non diceva
 * come aveva pagato il cliente, ne' se i contanti erano arrivati, ne' quanto si
 * poteva restituire. Qui c'e' la riga da mostrare, calcolata con la stessa
 * regola che poi applica chi muove i soldi.
 */
export function pagamentoPerChiDecide(ordine: OrdineDaRimborsare): {
  comeHaPagato: string;
  massimoCents: number;
  avviso: string | null;
} {
  const tipo = tipoDiPagamento(ordine);
  const rimborsabile = quantoSiPuoRestituire(ordine);
  let comeHaPagato = 'Nessun pagamento rimborsabile';
  if (tipo === 'carta') comeHaPagato = 'Carta';
  if (tipo === 'contanti') {
    const credito = Math.max(0, Math.round(Number(ordine.wallet_applied_cents ?? 0)));
    comeHaPagato =
      `Contanti alla consegna, ${contantiIncassati(ordine) ? 'incassati' : 'NON incassati'}` +
      (credito > 0 ? ` (più ${formatPriceFromCents(credito)} di credito MyCity)` : '');
  }
  return {
    comeHaPagato,
    massimoCents: rimborsabile.massimoCents,
    avviso: rimborsabile.perche === 'ok' ? null : motivoNienteDaRestituire(rimborsabile.perche),
  };
}

/**
 * 31/10/2026 — IL RECESSO: QUANDO SI CHIUDE E QUANTO SI RIMBORSA.
 *
 * Il ripensamento (motivo CHANGED_MIND) e' il recesso del consumatore (Cod. Cons.
 * artt. 52, 56 e 57). Il negozio non puo' dire di no e, tornata la merce, deve
 * restituire il prezzo INTERO dei prodotti resi, piu' la consegna quando torna
 * tutto l'ordine. Puo' scendere sotto l'intero solo se la merce e' tornata
 * rovinata o usata oltre la prova (art. 57 c.2), e deve scriverlo: la nota
 * arriva al cliente.
 *
 * Il collaudo del 31/10 ha chiuso un recesso da 30 € con 1 centesimo: la merce
 * era tornata, il cliente restava senza soldi e il bonifico al negozio ripartiva.
 * La regola vive qui, una volta: la usano le rotte `avanza` e `decide` e la
 * scheda del negozio.
 */
export const MOTIVO_DEL_RECESSO = 'CHANGED_MIND';
/** I giorni che il cliente ha per rispedire la merce (Cod. Cons. art. 57). */
export const GIORNI_PER_RISPEDIRE = 14;
/** Sotto questa lunghezza la nota non spiega niente: «x» non e' un motivo. */
export const MOTIVO_MINIMO_CARATTERI = 10;

export interface ResoDaValutare {
  reason?: string | null;
  status: string;
  created_at?: string | null;
  decided_at?: string | null;
}

export function eUnRecesso(reso: { reason?: string | null }): boolean {
  return reso.reason === MOTIVO_DEL_RECESSO;
}

/**
 * Da quando corrono i 14 giorni per rispedire: dal piu' tardi fra la richiesta e
 * l'approvazione. Chi aspetta il via del negozio prima di spedire non perde giorni.
 */
function inizioDeiGiorni(reso: ResoDaValutare): number | null {
  const date = [reso.created_at, reso.decided_at]
    .map((d) => Date.parse(d ?? ''))
    .filter((t) => Number.isFinite(t));
  return date.length > 0 ? Math.max(...date) : null;
}

/**
 * 28/11/2026 (onda 3, R14-016) — L'ULTIMO GIORNO PER RISPEDIRE, DETTO AL CLIENTE.
 *
 * Il giorno `AAAA-MM-GG` (a Piacenza) fino al quale il cliente può rispedire la merce di un recesso
 * approvato: lo stesso conto che usa `percheIlRecessoNonSiChiude` per lasciar chiudere il negozio
 * (14 giorni di calendario dal più tardi fra richiesta e approvazione, spostati al primo giorno
 * lavorativo). L'email dell'approvazione lo scrive: il cliente non deve scoprirlo dalla chiusura.
 * `null` se il reso non è un recesso o non ha date leggibili.
 */
export function ultimoGiornoPerRispedire(reso: ResoDaValutare): string | null {
  if (!eUnRecesso(reso)) return null;
  const inizio = inizioDeiGiorni(reso);
  return inizio === null ? null : ultimoGiornoDelRecesso(inizio);
}

/**
 * Perche' il NEGOZIO (o l'amministratore) non puo' chiudere questo reso senza
 * rimborso; `null` se puo'. Il cliente che ritira la sua richiesta non passa da
 * qui: rinunciare al proprio recesso e' un suo diritto.
 */
export function percheIlRecessoNonSiChiude(reso: ResoDaValutare, adesso: number): string | null {
  if (!eUnRecesso(reso)) return null;
  if (reso.status === 'APPROVED') {
    const inizio = inizioDeiGiorni(reso);
    // 26/11/2026 — I 14 giorni si contano a giorni di calendario a Piacenza, come
    // il termine del recesso, non a blocchi di 24 ore: il quattordicesimo giorno
    // il negozio poteva chiudere all'ora esatta dell'approvazione, e dopo il
    // cambio d'ora d'autunno anche un'ora prima.
    if (inizio !== null && !recessoAperto(inizio, adesso)) return null;
    return (
      `Il cliente ha ${GIORNI_PER_RISPEDIRE} giorni dall'approvazione per rispedire la merce (Cod. Cons. art. 57): ` +
      'il recesso non si chiude senza rimborso prima che siano passati. Se ci ha ripensato, può ritirare lui la richiesta.'
    );
  }
  if (reso.status === 'REQUESTED') {
    return (
      'Il recesso non si può rifiutare né chiudere senza rimborso (Cod. Cons. artt. 52-57): approvalo, ' +
      "e quando la merce torna rimborsa l'intero. Se il cliente ci ha ripensato, può ritirare lui la richiesta: il bonifico riparte subito."
    );
  }
  const prossimo = reso.status === 'SHIPPED_BACK' ? 'segna la merce come ricevuta e poi rimborsa' : 'rimborsa';
  return (
    'Il recesso non si può chiudere senza rimborso (Cod. Cons. artt. 52-57): ' +
    `${prossimo}, anche meno dell'intero se la merce è tornata rovinata, scrivendo il motivo.`
  );
}

/**
 * 28/11/2026 (onda 3, R14-015) — LA MERCE TORNATA NON SI TIENE «SENZA RIMBORSO» SENZA DIRE PERCHÉ.
 *
 * Per i motivi diversi dal recesso (danneggiato, sbagliato, non come descritto) il negozio poteva
 * chiudere senza rimborso anche un reso con la merce già tornata in negozio (RECEIVED), senza una
 * parola: il cliente restava senza merce e senza soldi, e il bonifico al negozio ripartiva. È il
 * rifiuto per una porta laterale, ma il rifiuto da `decide` arriva al cliente col motivo. Da RECEIVED
 * adesso si chiude senza rimborso solo scrivendo il motivo (la stessa soglia del recesso sotto
 * l'intero), che arriva al cliente per email. Chi ritira la sua richiesta non passa da qui.
 * `null` se si può chiudere.
 */
export function percheIlResoTornatoNonSiChiudeSenzaMotivo(reso: { status: string }, nota?: string | null): string | null {
  if (reso.status !== 'RECEIVED') return null;
  if ((nota ?? '').trim().length >= MOTIVO_MINIMO_CARATTERI) return null;
  return (
    'La merce è già tornata in negozio: per chiudere il reso senza rimborso scrivi nella nota il motivo ' +
    '(arriva al cliente per email). Altrimenti rimborsa, anche in parte se la merce non è come doveva tornare.'
  );
}

/**
 * L'intero del recesso: il residuo dell'ordine se torna tutto (consegna compresa),
 * altrimenti il prezzo della riga resa, mai oltre il residuo.
 */
export function interoDelRecesso(massimoCents: number, rigaResaCents: number | null): number {
  return rigaResaCents === null ? massimoCents : Math.min(rigaResaCents, massimoCents);
}

export interface RigaDellOrdine {
  id: string;
  unit_price?: number | string | null;
  quantity?: number | string | null;
}

/**
 * Il prezzo della riga resa, in centesimi. `null` vuol dire che torna tutto
 * l'ordine: nessuna riga indicata, la riga non si trova, o e' l'unica dell'ordine
 * (allora l'intero comprende la consegna).
 */
export function rigaResaCents(
  righe: RigaDellOrdine[] | null,
  orderItemId: string | null,
  /**
   * 5/11/2026 — Lo sconto del codice sull'ordine (`discount_amount`, in centesimi).
   * L'intero della riga e' quello che il cliente ha pagato per lei: la sua parte
   * del codice si toglie in proporzione. Senza, l'intero era prezzo per quantita'
   * e un rimborso giusto (pro quota) veniva fermato come «meno dell'intero».
   */
  scontoCents = 0,
): number | null {
  if (!orderItemId || !righe || righe.length <= 1) return null;
  const riga = righe.find((r) => r.id === orderItemId);
  if (!riga) return null;
  const lordo = (r: RigaDellOrdine) => Math.round(Number(r.unit_price ?? 0) * Number(r.quantity ?? 1) * 100);
  const suaCents = lordo(riga);
  const sconto = Math.max(0, Math.round(scontoCents));
  if (sconto <= 0) return suaCents;
  const tuttiCents = righe.reduce((s, r) => s + lordo(r), 0);
  if (tuttiCents <= 0) return suaCents;
  return Math.max(0, suaCents - Math.round((sconto * suaCents) / tuttiCents));
}

/** Perche' questo importo non basta a chiudere il recesso; `null` se basta. */
export function percheIlRimborsoDelRecessoNonBasta(input: {
  reso: { reason?: string | null };
  importoCents: number;
  interoCents: number;
  motivo?: string | null;
}): string | null {
  if (!eUnRecesso(input.reso)) return null;
  if (input.importoCents >= input.interoCents) return null;
  if ((input.motivo ?? '').trim().length >= MOTIVO_MINIMO_CARATTERI) return null;
  return (
    `Col recesso il rimborso è l'intero: ${formatPriceFromCents(input.interoCents)} (Cod. Cons. artt. 56-57). ` +
    'Puoi rimborsare meno solo se la merce è tornata rovinata o usata oltre la prova: scrivilo nella nota, arriva al cliente.'
  );
}
