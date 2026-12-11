/**
 * LE DODICI VOCI EUROPEE — 4/12/2026.
 *
 * Nicola, dalla chat: «Noi possiamo inserire dentro mycity tutte e 12». L'Unione europea misura
 * quanto è digitale un'attività con dodici voci: ogni voce vale un punto, e da 4 punti si è al
 * «livello base» (Eurostat, Digital Intensity Index). Questo file dice, per un negozio, quali voci
 * ha già, quali gli porta un abbonamento e quali MyCity non ha ancora. Il riquadro del pannello
 * (components/seller/RiquadroDodiciVoci.tsx) si limita a disegnare quello che esce da qui.
 *
 * La regola che tiene tutto: una voce conta SOLO se è vera nei dati del negozio. Il numero lo
 * leggerà un negoziante che magari lo allega a una domanda di contributo: un punto regalato è una
 * bugia scritta da noi. Quindi:
 *  · la vetrina su MyCity non vale come «sito»: è una pagina dentro il marketplace. Per lo stesso
 *    motivo non valgono un profilo social, una pagina su Amazon o eBay, un Linktree, la scheda su
 *    Google Maps o un link di WhatsApp scritti al posto del sito (collaudo del 4/12, sera: con
 *    facebook.com/… il riquadro diceva «Un sito tuo · Ce l'hai»). Vale il sito dell'attività, anche
 *    quello fatto da noi: ma quello lo dicono i dati (il sito dell'ordine, la riga del pulsante), non
 *    l'indirizzo scritto (nono collaudo, G-1: un /sito/… scritto può essere di un altro negozio);
 *  · «leggere i dati delle vendite» conta quando ci sono vendite da leggere;
 *  · le vendite online, ai privati e in generale, contano per l'Unione europea solo sopra l'1%
 *    dell'incasso dell'anno, che noi non conosciamo: le misura il negozio;
 *  · un abbonamento regalato non vale come servizio pagato (ma chi ce l'ha non viene invitato a
 *    sceglierne uno); uno in ritardo di pagamento sì, perché il servizio è suo e lo sta pagando.
 *
 * 4/12/2026, sera — LE FONDAMENTA (Nicola: «di tutte e undici… le fondamenta in verità»). Il conto
 * legge anche quello che il negozio dichiara e quello che fa su MyCity (migrations/999zq, letto da
 * lib/digitalizzazione/leggi-fondamenta.ts). Ogni dato che manca lascia la voce com'era: le fondamenta
 * aggiungono punti solo quando c'è il dato che li prova.
 *  · le vendite online, ai privati e in generale, contano quando quelle dell'ultimo anno su MyCity
 *    superano l'1% dell'incasso che il negozio ha scritto (IVA compresa, come lo scontrino: anche le
 *    nostre la comprendono). Le nostre sono le uniche che vediamo, e il database le conta per difetto:
 *    solo ordini pagati per intero, meno rimborsi e spedizione;
 *  · la linea conta quando il negozio scrive che va ad almeno 30 megabit al secondo;
 *  · «più di metà di chi lavora usa internet»: il titolare è nel pannello, più i collaboratori entrati;
 *  · la gestione dei clienti conta quando ci sono clienti: la lista si raccoglie dagli ordini, si
 *    scarica per Excel e ogni cliente può avere una nota;
 *  · il gestionale conta quando la cassa telematica manda le vendite al banco (ancora mai: fase 2);
 *  · la scheda dalla foto conta se il negozio l'ha usata nell'ultimo anno;
 *  · il servizio pagato completo conta quando l'abbonamento pagato si somma a clienti e gestionale.

 *
 * Le spiegazioni dicono «scrivi qui sotto» solo quando il modulo dei numeri sotto il riquadro c'è
 * (`moduloNumeri`): prima della migrazione, o se la lettura non riesce, il modulo non compare.
 *
 * I nomi delle voci sono scritti per il negoziante (CONTESTO_BUSINESS.md §2.1: con lui non si parla
 * di «tecnologia» né di «intelligenza artificiale»): la voce europea sull'IA qui si chiama per
 * quello che fa, «la scheda del prodotto scritta dalla foto».
 */

import { indirizzoWebPubblico, linkGoogleMaps } from '@/lib/indirizzi-pubblici';
import { eUnaPaginaDelMarketplace, eUnIndirizzoDeiNostriSiti, indirizzoNostroDaMostrare, type IndirizzoNostroDelNegozio } from '@/lib/agenzia/indirizzi-nostri';

export const VOCI = [
  'sito',
  'social',
  'servizio_pagato',
  'vendite_privati',
  'analisi',
  'vendite_un_percento',
  'clienti',
  'gestionale',
  'scheda_dalla_foto',
  'servizio_pagato_avanzato',
  'collaboratori',
  'linea',
] as const;
export type Voce = (typeof VOCI)[number];

/**
 * `si` conta un punto. Gli altri no:
 *  · `con_abbonamento` — MyCity la porta con un abbonamento (il riquadro manda a sceglierlo);
 *  · `a_meta`          — c'è un pezzo, non basta per dire di sì;
 *  · `non_ancora`      — MyCity non la offre ancora;
 *  · `dipende_da_te`   — la misura il negozio, non noi.
 */
export type StatoVoce = 'si' | 'con_abbonamento' | 'a_meta' | 'non_ancora' | 'dipende_da_te';

/** Da quanti punti l'Unione europea parla di «livello base». */
export const SOGLIA_LIVELLO_BASE = 4;

export type SegnaliNegozio = {
  /** L'indirizzo del sito dell'attività scritto in «I tuoi canali» (vuoto = non ce l'ha). */
  sitoWeb: string | null | undefined;
  /** Instagram, Facebook, TikTok scritti in «I tuoi canali». */
  social: Array<string | null | undefined>;
  /**
   * L'abbonamento dei servizi: `pagato` (attivo o in ritardo di pagamento), `regalato` (compreso
   * senza canone), `nessuno`.
   */
  abbonamento: 'nessuno' | 'pagato' | 'regalato';
  /** Ha già venduto dal marketplace (ordini pagati e non annullati)? `null` = non si sa. */
  haVenduto: boolean | null;
  /** Gli strumenti spenti al lancio (lib/funzioni-al-lancio.ts, AI_NEGOZI_ACCESA). */
  schedaDallaFotoAccesa: boolean;
  /**
   * L'indirizzo del sito fatto da noi, già online (lib/agenzia/lavoro-dell-ordine.ts, `sito.indirizzo`).
   * Vale come sito anche se il titolare non l'ha scritto nei suoi canali.
   */
  sitoFattoDaNoi?: string | null;
  /**
   * Settimo collaudo (10/12/2026): il negozio ha online il sito del pulsante «Genera il mio sito». Solo il sì o il no,
   * dal server (lib/agenzia/sito-del-pulsante-conta.ts, nel preventivo). Vale come sito anche se non è scritto nei canali.
   */
  sitoDelPulsante?: boolean;
  /**
   * Decimo collaudo (B M-1): l'indirizzo nostro scritto in «I tuoi canali», detto dal server per questo negozio
   * (`indirizzoNostro` del preventivo). Da qui non si sa di chi è una vetrina: «la tua vetrina» solo se lo dice il server.
   */
  indirizzoNostro?: IndirizzoNostroDelNegozio | null;
  /** Quello che il negozio dichiara e quello che fa su MyCity. `null` o assente: non lo sappiamo. */
  fondamenta?: Fondamenta | null;
  /** Sotto il riquadro c'è il modulo per scrivere incasso, linea e persone. */
  moduloNumeri?: boolean;
};

/** Ogni campo `null` vuol dire «non lo sappiamo»: la voce resta com'era senza. */
export type Fondamenta = {
  incassoAnnuoEuro: number | null;
  lineaMbps: number | null;
  personeCheLavorano: number | null;
  /** Le vendite dell'ultimo anno su MyCity, in centesimi, contate per difetto. */
  venditeOnlineAnnoCents: number | null;
  /** Le persone entrate nel pannello oltre al titolare. */
  collaboratoriAttivi: number | null;
  /** La cassa telematica ha mandato le vendite al banco negli ultimi 30 giorni. */
  gestionaleConCassa: boolean | null;
  /** Il negozio ha usato la scheda dalla foto nell'ultimo anno. */
  schedaDallaFotoUsata: boolean | null;
};

/** Da quanti megabit al secondo la linea conta per l'Unione europea. */
export const SOGLIA_LINEA_MBPS = 30;

/** Le vendite online contano quando SUPERANO l'1% dell'incasso dell'anno (la regola europea: «più dell'1%»). */
/** Sotto questo incasso in un anno il numero scritto si fa controllare: di solito mancano le migliaia. */
export const INCASSO_MINIMO_CREDIBILE = 1000;

export function superaLUnoPerCento(venditeCents: number, incassoAnnuoEuro: number): boolean {
  return incassoAnnuoEuro > 0 && venditeCents > incassoAnnuoEuro; // l'1% di N euro sono N centesimi
}

const euro = (cents: number) => new Intl.NumberFormat('it-IT', { maximumFractionDigits: 0 }).format(Math.floor(cents / 100));

export type RigaVoce = { voce: Voce; titolo: string; stato: StatoVoce; spiegazione: string };

export type DodiciVoci = {
  righe: RigaVoce[];
  /** Le voci con stato `si`. */
  punti: number;
  livelloBase: boolean;
  /** Quanti punti in più porterebbe un abbonamento, oggi. */
  puntiConAbbonamento: number;
};

const TITOLI: Record<Voce, string> = {
  sito: 'Un sito tuo',
  social: 'I social',
  servizio_pagato: 'Un servizio online pagato ogni mese',
  vendite_privati: 'Vendere online ai privati',
  analisi: 'Leggere i dati delle vendite',
  vendite_un_percento: 'Vendite online pari all’1% dell’incasso',
  clienti: 'La gestione dei clienti',
  gestionale: 'Il gestionale',
  scheda_dalla_foto: 'La scheda del prodotto scritta dalla foto',
  servizio_pagato_avanzato: 'Un servizio online pagato, completo',
  collaboratori: 'Più di metà di chi lavora usa internet per il lavoro',
  linea: 'Una linea internet da almeno 30 megabit al secondo',
};

const pieno = (v: string | null | undefined) => typeof v === 'string' && v.trim() !== '';

function leggiIndirizzo(indirizzo: string): URL | null {
  try {
    return new URL(/^https?:\/\//i.test(indirizzo.trim()) ? indirizzo.trim() : `https://${indirizzo.trim()}`);
  } catch {
    return null;
  }
}

const sulDominio = (host: string, d: string) => host === d || host.endsWith(`.${d}`);
const host = (url: URL) => url.hostname.toLowerCase().replace(/\.$/, '');

/**
 * È una pagina del marketplace, e non un sito suo? Nono collaudo (M-3): la domanda è quella sola di
 * lib/agenzia/indirizzi-nostri.ts, la stessa del preventivo, dell'offerta, dell'Analisi e della misura di Google.
 * Ogni pagina del marketplace fuori da `/sito` conta: una vetrina, sua o di altri, o un'altra pagina. Di chi è la
 * vetrina lo dice il server (decimo collaudo, B M-1). `mycity.it` non è un indirizzo nostro.
 */
export function eLaVetrinaSuMyCity(indirizzo: string): boolean {
  return eUnaPaginaDelMarketplace(indirizzo);
}

/** Decimo collaudo (B M-1): la frase per l'abbonato che ha scritto una pagina di MyCity come sito, detta per lui. */
export const FRASE_PAGINA_NOSTRA_ABBONATO: Record<'vetrina-sua' | 'vetrina-altrui' | 'pagina', string> = {
  'vetrina-sua': 'L’indirizzo che hai scritto è la tua vetrina su MyCity, che non conta come sito. Scrivi in «I tuoi canali» l’indirizzo del tuo sito.',
  'vetrina-altrui': 'L’indirizzo che hai scritto è la vetrina di un altro negozio su MyCity, non la tua: non conta come sito. Scrivi in «I tuoi canali» l’indirizzo del tuo sito.',
  pagina: 'L’indirizzo che hai scritto è una pagina di MyCity, non un sito tuo: non conta come sito. Scrivi in «I tuoi canali» l’indirizzo del tuo sito.',
};

/** I social: un loro indirizzo è un profilo, non un sito (e vale come social). */
const DOMINI_SOCIAL = [
  'facebook.com', 'fb.com', 'fb.me', 'instagram.com', 'instagr.am', 'tiktok.com', 'youtube.com', 'youtu.be',
  'x.com', 'twitter.com', 'linkedin.com', 'pinterest.com', 'pinterest.it', 'threads.net', 'threads.com',
];
/** Pagine dentro un servizio di altri: elenchi di link, mappe, chat, marketplace, consegne, prenotazioni. */
const DOMINI_NON_SITO = [
  'linktr.ee', 'linkin.bio', 'lnk.bio', 'bio.link', 'beacons.ai', 'wa.me', 'whatsapp.com', 't.me', 'telegram.me',
  'maps.app.goo.gl', 'g.page', 'g.co', 'goo.gl', 'share.google', 'maps.apple', 'maps.apple.com',
  'glovoapp.com', 'justeat.it', 'ubereats.com', 'thefork.it', 'booking.com', 'etsy.com', 'subito.it', 'paginegialle.it',
  // 4/12/2026, notte (collaudo) — I link corti che si copiano dal telefono: Amazon, WhatsApp, Messenger,
  // Instagram, LinkedIn, Pinterest, X. E i «siti» gratuiti dentro il profilo Google dell'attività.
  'amzn.to', 'amzn.eu', 'a.co', 'wa.link', 'm.me', 'ig.me', 'lnkd.in', 'pin.it', 't.co', 'business.site',
];
/** Le stesse famiglie con tanti domini nazionali (amazon.it, amazon.de, ebay.co.uk…). */
// Il suffisso è quello di un paese (amazon.it, ebay.co.uk, amazon.com.br), alla fine del nome: «ebay.forno.it»
// e «amazon.com.forno.it» sono siti di altri (terzo collaudo, 4/12 notte).
const SUFFISSO_DI_PAESE = '(com|[a-z]{2}|co\\.[a-z]{2}|com\\.[a-z]{2})$';
const FAMIGLIE_NON_SITO = new RegExp(`(^|\\.)(amazon|ebay|tripadvisor|deliveroo|yelp)\\.${SUFFISSO_DI_PAESE}`);
const GOOGLE = new RegExp(`(^|\\.)google\\.${SUFFISSO_DI_PAESE}`);

/** È un profilo su un social? */
export function eUnProfiloSocial(indirizzo: string): boolean {
  const url = leggiIndirizzo(indirizzo);
  return !!url && DOMINI_SOCIAL.some((d) => sulDominio(host(url), d));
}

/**
 * È una pagina dentro il servizio di qualcun altro, e non un sito suo? La vetrina su MyCity, un
 * social, Amazon o eBay, un Linktree, Google Maps, WhatsApp, un'app di consegne o di prenotazioni.
 */
export function nonEUnSitoSuo(indirizzo: string): boolean {
  // 4/12/2026, notte (collaudo) — Un testo che non è un indirizzo («Non ho un sito», «nessuno», «-»)
  // non è un sito: prima valeva «Ce l'hai», perché qui si rispondeva «non so» con false.
  if (!eUnIndirizzoWeb(indirizzo)) return true;
  const url = leggiIndirizzo(indirizzo) as URL;
  const h = host(url);
  if (eLaVetrinaSuMyCity(indirizzo) || eUnProfiloSocial(indirizzo)) return true;
  if (DOMINI_NON_SITO.some((d) => sulDominio(h, d)) || FAMIGLIE_NON_SITO.test(h)) return true;
  // Le mappe di Google: la stessa regola della scheda Google del negozio (lib/indirizzi-pubblici.ts),
  // che conosce già tutti i modi di copiarla. Lì vale solo https: qui conta il posto, non il protocollo.
  const sicuro = new URL(url.toString());
  sicuro.protocol = 'https:';
  if (linkGoogleMaps(sicuro.toString())) return true;
  // Tutto quello che sta sotto google.<paese> è una pagina di Google (la scheda dell'attività, il link per
  // le recensioni, il pannello del profilo), tranne i siti fatti con Google Sites (terzo collaudo, 4/12 notte).
  return GOOGLE.test(h) && !h.startsWith('sites.google.');
}

/**
 * È un indirizzo web? La stessa regola del modulo «I tuoi canali» (lib/indirizzi-pubblici.ts): un nome
 * di dominio vero, niente numeri IP, niente nome e password dentro, niente porte. Qui conta il posto, non
 * il protocollo: un «http://» vecchio si legge come «https://».
 *
 * Terzo collaudo, 4/12 notte — prima la regola era più larga di quella del modulo, e i valori salvati
 * prima delle regole di oggi passavano: «fornomario@gmail.com» (letto come utente@gmail.com) e un numero
 * di telefono (letto come un numero IP) valevano come sito.
 */
export function eUnIndirizzoWeb(indirizzo: string): boolean {
  return indirizzoWebPubblico(indirizzo.trim().replace(/^http:\/\//i, 'https://')) !== null;
}

/**
 * Il negozio ha già venduto dal marketplace? Dal conteggio di sempre della funzione del database
 * `numeri_del_negozio` (migrazione 126: `ordini_contati`, pagati e non annullati). Se quel numero
 * non arriva, restano gli ordini degli ultimi trenta giorni: uno zero lì non vuol dire «mai», e
 * allora la risposta è `null`, «non so».
 */
export function haGiaVenduto(ordiniDiSempre: unknown, ordiniUltimi30: number): boolean | null {
  if (typeof ordiniDiSempre === 'number' && Number.isFinite(ordiniDiSempre)) return ordiniDiSempre > 0 || ordiniUltimi30 > 0;
  return ordiniUltimi30 > 0 ? true : null;
}

/** Nono collaudo (G-1): un sito fatto da noi scritto nella casella «Sito web», che non è il sito del pulsante del negozio. */
export const FRASE_NOSTRO_NON_TUO = 'L’indirizzo che hai scritto è un sito fatto da MyCity, ma non risulta generato da te: non conta come sito tuo.';

export function dodiciVoci(s: SegnaliNegozio): DodiciVoci {
  const f = s.fondamenta ?? null;
  const sitoScritto = pieno(s.sitoWeb);
  const illeggibile = sitoScritto && !eUnIndirizzoWeb(s.sitoWeb as string);
  const vetrina = sitoScritto && !illeggibile && eLaVetrinaSuMyCity(s.sitoWeb as string);
  // Decimo collaudo (B M-1): la sua vetrina, quella di un altro o un'altra pagina. «La sua» solo se lo dice il server.
  const daMostrare = vetrina ? indirizzoNostroDaMostrare(s.sitoWeb, s.indirizzoNostro) : null;
  const paginaNostra = daMostrare === 'vetrina-sua' || daMostrare === 'vetrina-altrui' ? daMostrare : 'pagina';
  // 10/12/2026 (ottavo collaudo, M-B) — L'indirizzo di un sito fatto da noi (/sito/…) scritto in «I tuoi canali» non è
  // il sito suo. Nono collaudo (G-1): non è nemmeno il sito del pulsante, che lo dice solo la riga nel database
  // (`s.sitoDelPulsante`, dal preventivo). Può essere il sito di un altro negozio.
  const nostroScritto = sitoScritto && !illeggibile && eUnIndirizzoDeiNostriSiti(s.sitoWeb);
  const altroServizio = sitoScritto && !illeggibile && !vetrina && !nostroScritto && nonEUnSitoSuo(s.sitoWeb as string);
  const sitoSuoScritto = sitoScritto && !illeggibile && !vetrina && !altroServizio && !nostroScritto;
  const sitoNostro = pieno(s.sitoFattoDaNoi) && !nonEUnSitoSuo(s.sitoFattoDaNoi as string);
  const sitoDelPulsante = s.sitoDelPulsante === true;
  const haSito = sitoSuoScritto || sitoNostro || sitoDelPulsante;
  // Un profilo social scritto al posto del sito è comunque un profilo social.
  const haSocial = s.social.some(pieno) || (sitoScritto && eUnProfiloSocial(s.sitoWeb as string));
  const modulo = s.moduloNumeri === true;
  const abbonato = s.abbonamento !== 'nessuno';
  const UN_PERCENTO = 'Per l’Unione europea conta quando in un anno le vendite online superano l’1% di quello che incassi: con 150.000 euro di incasso, 1.500 euro.';

  // Le vendite online dell'anno contro l'incasso dichiarato: se ci sono tutti e due i numeri.
  const incasso = f?.incassoAnnuoEuro ?? null;
  const vendute = f?.venditeOnlineAnnoCents ?? null;
  // Terzo collaudo, 4/12 notte — L'incasso dell'anno comprende anche le vendite online: se le vendite già
  // misurate lo superano (con un euro di tolleranza per i centesimi che il modulo toglie), il numero scritto
  // è sbagliato, spesso «150» per 150 mila, e regalava due punti.
  // Quarto collaudo — Lo stesso errore con poche vendite online (100 € venduti, «150» scritto) passava: sotto
  // i mille euro in un anno l'incasso va controllato, tranne per chi vende solo online (vendite ≈ incasso).
  const piuDellIncasso = incasso !== null && vendute !== null && vendute > (incasso + 1) * 100;
  const incassoTroppoBasso = incasso !== null && vendute !== null && incasso < INCASSO_MINIMO_CREDIBILE && vendute < incasso * 99;
  const conto = incasso !== null && incasso > 0 && vendute !== null
    ? { incasso, vendute, piuDellIncasso, incassoTroppoBasso, ok: !piuDellIncasso && !incassoTroppoBasso && superaLUnoPerCento(vendute, incasso) }
    : null;
  const venditeOnline = (base: { stato: StatoVoce; spiegazione: string }): { stato: StatoVoce; spiegazione: string } =>
    conto === null
      ? base
      : conto.piuDellIncasso
        ? { stato: 'a_meta', spiegazione: `Nell’ultimo anno hai venduto su MyCity ${euro(conto.vendute)} euro, più dei ${euro(conto.incasso * 100)} euro che hai scritto come incasso dell’anno. L’incasso comprende anche le vendite online: controlla il numero nei tuoi numeri (150.000, non 150).` }
      : conto.incassoTroppoBasso
        ? { stato: 'a_meta', spiegazione: `Hai scritto ${euro(conto.incasso * 100)} euro come incasso di un anno intero: per un’attività è poco. Controlla il numero nei tuoi numeri: le migliaia si scrivono col punto, 150.000.` }
      : conto.ok
        ? { stato: 'si', spiegazione: `Nell’ultimo anno hai venduto su MyCity ${euro(conto.vendute)} euro: più dell’1% dei ${euro(conto.incasso * 100)} euro che incassi.` }
        : { stato: 'a_meta', spiegazione: `Nell’ultimo anno hai venduto su MyCity ${euro(conto.vendute)} euro. L’1% dei ${euro(conto.incasso * 100)} euro che incassi è ${euro(conto.incasso)} euro.` };
  // Cosa manca per fare il conto, detto solo se è vero e solo se il negozio può rimediare da qui.
  const cosaManca =
    incasso === null
      ? modulo ? ' Scrivi qui sotto quanto incassi in un anno, IVA compresa, e il conto lo faccio io.' : ''
      : vendute === null
        ? ' Le tue vendite dell’ultimo anno su MyCity non sono riuscito a leggerle: il conto lo rifaccio appena ci riesco.'
        : '';

  // Se il conto degli ordini non è arrivato («non so»), vendite pagate nell'anno vogliono dire «ha venduto»
  // (secondo collaudo, 4/12 notte: la pagina scriveva «non risultano vendite» accanto a 300 € venduti).
  const haVenduto = s.haVenduto === null && (f?.venditeOnlineAnnoCents ?? 0) > 0 ? true : s.haVenduto;
  const clientiSi = haVenduto === true;
  const gestionaleSi = f?.gestionaleConCassa === true;

  const persone = f?.personeCheLavorano ?? null;
  const nelPannello = 1 + Math.max(0, f?.collaboratoriAttivi ?? 0);

  const linea = f?.lineaMbps ?? null;

  const stati: Record<Voce, { stato: StatoVoce; spiegazione: string }> = {
    sito: haSito
      ? {
          stato: 'si',
          spiegazione: sitoSuoScritto
            ? 'Hai scritto l’indirizzo del tuo sito in «I tuoi canali».'
            : sitoNostro
              ? 'Il sito che abbiamo fatto per te è online.'
              : 'Il sito che hai generato con il pulsante «Genera il mio sito» è online.',
        }
      : nostroScritto
        // Nono collaudo (G-1): un sito fatto da noi senza la riga del pulsante del negozio. Non conta, e la frase non
        // lo chiama «vetrina» né «il tuo sito del pulsante».
        ? { stato: abbonato ? 'a_meta' : 'con_abbonamento', spiegazione: `${FRASE_NOSTRO_NON_TUO}${abbonato ? '' : ' Il sito arriva con l’abbonamento Base.'}` }
      : altroServizio
        ? { stato: abbonato ? 'a_meta' : 'con_abbonamento', spiegazione: `L’indirizzo che hai scritto come sito è una pagina dentro un altro servizio (un social, un marketplace, le mappe), che non conta come sito.${abbonato ? ' Scrivi in «I tuoi canali» l’indirizzo del tuo sito.' : ' Il sito arriva con l’abbonamento Base.'}` }
        : abbonato
          ? { stato: 'a_meta', spiegazione: vetrina
              ? FRASE_PAGINA_NOSTRA_ABBONATO[paginaNostra]
              : illeggibile
                ? 'Quello che hai scritto come sito non è un indirizzo web, come www.ilmionegozio.it. Scrivi in «I tuoi canali» l’indirizzo del tuo sito.'
                : 'Scrivi in «I tuoi canali» l’indirizzo del tuo sito, se ne hai uno fatto da altri: così conta.' }
          : { stato: 'con_abbonamento', spiegazione: 'La vetrina su MyCity non conta come sito: è una pagina dentro il marketplace. Il sito arriva con l’abbonamento Base.' },
    social: haSocial
      ? { stato: 'si', spiegazione: 'Hai almeno un profilo social in «I tuoi canali».' }
      : abbonato
        ? { stato: 'a_meta', spiegazione: 'Scrivi i tuoi profili social in «I tuoi canali»: così conta.' }
        : { stato: 'con_abbonamento', spiegazione: 'I post sui social, fatti da noi ogni mese, arrivano con l’abbonamento Base.' },
    servizio_pagato: s.abbonamento === 'pagato'
      ? { stato: 'si', spiegazione: 'Il tuo abbonamento è un servizio online pagato ogni mese.' }
      : s.abbonamento === 'regalato'
        ? { stato: 'a_meta', spiegazione: 'Il tuo abbonamento è compreso senza canone, quindi non conta come servizio pagato.' }
        : { stato: 'con_abbonamento', spiegazione: 'Stare su MyCity è gratis, quindi non conta. Conta un abbonamento pagato, dal Base in su.' },
    vendite_privati: haVenduto === true
      ? venditeOnline({ stato: 'dipende_da_te', spiegazione: `Vendi già ai privati dal marketplace. ${UN_PERCENTO}${cosaManca}` })
      : haVenduto === null
        ? { stato: 'a_meta', spiegazione: 'Negli ultimi 30 giorni non risultano vendite dal marketplace.' }
        : { stato: 'a_meta', spiegazione: 'Il marketplace vende ai cittadini: si comincia dal primo ordine.' },
    analisi: haVenduto === true
      ? { stato: 'si', spiegazione: 'La pagina «Andamento» legge le tue vendite: il netto della settimana, i prodotti più visti, le ore di punta.' }
      : { stato: 'a_meta', spiegazione: 'La pagina «Andamento» si riempie col tuo primo ordine.' },
    vendite_un_percento: venditeOnline({ stato: 'dipende_da_te', spiegazione: `${UN_PERCENTO}${cosaManca}` }),
    clienti: clientiSi
      ? { stato: 'si', spiegazione: 'La pagina «Clienti» li raccoglie dai tuoi ordini, e la lista si scarica per Excel.' }
      : { stato: 'a_meta', spiegazione: 'La pagina «Clienti» li raccoglie dai tuoi ordini: si riempie col primo.' },
    gestionale: gestionaleSi
      ? { stato: 'si', spiegazione: 'Le vendite al banco arrivano dalla cassa e stanno accanto a quelle online e alle scorte.' }
      : { stato: 'a_meta', spiegazione: 'Le scorte dei prodotti le tieni qui. Manca il collegamento con la cassa.' },
    scheda_dalla_foto: f?.schedaDallaFotoUsata === true
      ? { stato: 'si', spiegazione: 'Nell’ultimo anno hai scritto almeno una scheda prodotto partendo dalla foto.' }
      : s.schedaDallaFotoAccesa
        ? { stato: 'a_meta', spiegazione: 'È pronta nella pagina dei prodotti: conta quando la usi.' }
        : { stato: 'non_ancora', spiegazione: 'Non è ancora attiva su MyCity.' },
    servizio_pagato_avanzato: s.abbonamento === 'pagato' && clientiSi && gestionaleSi
      ? { stato: 'si', spiegazione: 'Il tuo servizio pagato si somma alla gestione dei clienti e al gestionale collegato alla cassa.' }
      : s.abbonamento === 'pagato'
        ? { stato: 'a_meta', spiegazione: `Hai il servizio pagato. Per contare come completo manca ${[!clientiSi && 'la gestione dei clienti', !gestionaleSi && 'il gestionale collegato alla cassa'].filter(Boolean).join(' e ')}.` }
        : { stato: 'non_ancora', spiegazione: 'Conta quando il servizio pagato comprende anche la gestione dei clienti e il gestionale completi.' },
    collaboratori: persone === null
      ? modulo
        ? { stato: 'dipende_da_te', spiegazione: 'Scrivi qui sotto quante persone lavorano nella tua attività, tu compreso: se sei solo tu, conta già.' }
        : f
          ? { stato: 'dipende_da_te', spiegazione: 'Dipende da quante persone lavorano nella tua attività: se sei solo tu, conta già.' }
          : { stato: 'non_ancora', spiegazione: 'Oggi nel pannello entra solo il titolare.' }
      : nelPannello * 2 > persone
        ? { stato: 'si', spiegazione: persone === 1 ? 'Lavori da solo e usi internet per il lavoro: conta.' : `Nel pannello entrano ${nelPannello} persone su ${persone}: più di metà.` }
        : { stato: 'non_ancora', spiegazione: `Lavorate in ${persone}: ne serve più di metà su internet per il lavoro. Oggi nel pannello ${nelPannello === 1 ? 'entra solo il titolare' : `entrate in ${nelPannello}`}.` },
    linea: linea === null
      ? { stato: 'dipende_da_te', spiegazione: `Dipende dalla linea del negozio. Puoi misurarla gratis sul sito misurainternet.it${modulo ? ' e scrivere qui sotto quanto va' : ''}.` }
      : linea >= SOGLIA_LINEA_MBPS
        ? { stato: 'si', spiegazione: `Hai scritto che la tua linea va a ${linea} megabit al secondo: ne bastano ${SOGLIA_LINEA_MBPS}.` }
        : { stato: 'a_meta', spiegazione: `Hai scritto che la tua linea va a ${linea} megabit al secondo: ne servono almeno ${SOGLIA_LINEA_MBPS}.` },
  };

  const righe = VOCI.map((voce) => ({ voce, titolo: TITOLI[voce], ...stati[voce] }));
  const punti = righe.filter((r) => r.stato === 'si').length;
  return {
    righe,
    punti,
    livelloBase: punti >= SOGLIA_LIVELLO_BASE,
    puntiConAbbonamento: righe.filter((r) => r.stato === 'con_abbonamento').length,
  };
}
