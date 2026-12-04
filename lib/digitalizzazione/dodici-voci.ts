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
 *  · la vetrina su MyCity non vale come «sito»: è una pagina dentro il marketplace. Vale il sito
 *    dell'attività, anche quello fatto da noi su /sito/…, quando il titolare ne scrive l'indirizzo
 *    in «I tuoi canali» (con un abbonamento il sito fatto da noi c'è, ma qui non ne leggiamo
 *    l'indirizzo: lo chiediamo a lui invece di darlo per scritto);
 *  · «leggere i dati delle vendite» conta quando ci sono vendite da leggere;
 *  · le vendite online, ai privati e in generale, contano per l'Unione europea solo sopra l'1%
 *    dell'incasso dell'anno, che noi non conosciamo: le misura il negozio;
 *  · un abbonamento regalato non vale come servizio pagato (ma chi ce l'ha non viene invitato a
 *    sceglierne uno); uno in ritardo di pagamento sì, perché il servizio è suo e lo sta pagando;
 *  · gestione dei clienti e gestionale contano mezzo, e quindi zero.

 * I nomi delle voci sono scritti per il negoziante (CONTESTO_BUSINESS.md §2.1: con lui non si parla
 * di «tecnologia» né di «intelligenza artificiale»): la voce europea sull'IA qui si chiama per
 * quello che fa, «la scheda del prodotto scritta dalla foto».
 */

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
};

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

/** I domini di MyCity: un indirizzo lì è la vetrina, salvo i siti fatti da noi sotto /sito/. */
const DOMINI_MYCITY = ['mycity-marketplace.com', 'mycity.it'];

/** È la vetrina del negozio su MyCity, e non un sito suo? */
export function eLaVetrinaSuMyCity(indirizzo: string): boolean {
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(indirizzo.trim()) ? indirizzo.trim() : `https://${indirizzo.trim()}`);
  } catch {
    return false;
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  const diMyCity = DOMINI_MYCITY.some((d) => host === d || host.endsWith(`.${d}`));
  return diMyCity && !url.pathname.startsWith('/sito/');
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

export function dodiciVoci(s: SegnaliNegozio): DodiciVoci {
  const sitoScritto = pieno(s.sitoWeb);
  const vetrina = sitoScritto && eLaVetrinaSuMyCity(s.sitoWeb as string);
  const haSito = sitoScritto && !vetrina;
  const haSocial = s.social.some(pieno);
  const abbonato = s.abbonamento !== 'nessuno';
  const UN_PERCENTO = 'Per l’Unione europea conta quando in un anno le vendite online superano l’1% di quello che incassi: con 150.000 euro di incasso, 1.500 euro.';

  const stati: Record<Voce, { stato: StatoVoce; spiegazione: string }> = {
    sito: haSito
      ? { stato: 'si', spiegazione: 'Hai scritto l’indirizzo del tuo sito in «I tuoi canali».' }
      : abbonato
        ? { stato: 'a_meta', spiegazione: vetrina
            ? 'L’indirizzo che hai scritto è la tua vetrina su MyCity, che non conta come sito. Scrivi in «I tuoi canali» l’indirizzo del tuo sito.'
            : 'Scrivi in «I tuoi canali» l’indirizzo del tuo sito, anche quello fatto da noi: così conta.' }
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
    vendite_privati: s.haVenduto === true
      ? { stato: 'dipende_da_te', spiegazione: `Vendi già ai privati dal marketplace. ${UN_PERCENTO}` }
      : s.haVenduto === null
        ? { stato: 'a_meta', spiegazione: 'Negli ultimi 30 giorni non risultano vendite dal marketplace.' }
        : { stato: 'a_meta', spiegazione: 'Il marketplace vende ai cittadini: si comincia dal primo ordine.' },
    analisi: s.haVenduto === true
      ? { stato: 'si', spiegazione: 'La pagina «Andamento» legge le tue vendite: il netto della settimana, i prodotti più visti, le ore di punta.' }
      : { stato: 'a_meta', spiegazione: 'La pagina «Andamento» si riempie col tuo primo ordine.' },
    vendite_un_percento: { stato: 'dipende_da_te', spiegazione: UN_PERCENTO },
    clienti: { stato: 'a_meta', spiegazione: 'La pagina «Clienti» li raccoglie dagli ordini, ma per ora non si possono scaricare.' },
    gestionale: { stato: 'a_meta', spiegazione: 'Le scorte dei prodotti le tieni qui. Manca il collegamento con la cassa.' },
    scheda_dalla_foto: s.schedaDallaFotoAccesa
      ? { stato: 'a_meta', spiegazione: 'È pronta nella pagina dei prodotti: conta quando la usi.' }
      : { stato: 'non_ancora', spiegazione: 'Non è ancora attiva su MyCity.' },
    servizio_pagato_avanzato: { stato: 'non_ancora', spiegazione: 'Conta quando il servizio pagato comprende anche la gestione dei clienti e il gestionale completi.' },
    collaboratori: { stato: 'non_ancora', spiegazione: 'Oggi nel pannello entra solo il titolare.' },
    linea: { stato: 'dipende_da_te', spiegazione: 'Dipende dalla linea del negozio. Puoi misurarla gratis sul sito misurainternet.it.' },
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
