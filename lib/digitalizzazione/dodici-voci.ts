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
 * bugia scritta da noi. Per questo la vetrina su MyCity non vale come «sito» (è una pagina dentro
 * il marketplace, non il sito dell'attività); sito e social contano solo se il titolare li ha
 * scritti in «I tuoi canali», anche con un abbonamento (non ogni abbonamento comprende il sito, e
 * qui non sappiamo quali servizi ha scelto); la gestione dei clienti e il gestionale contano mezzo
 * e quindi zero; e le due voci che dipendono dal negozio (la linea e l'1% delle vendite) non
 * contano finché non le misura lui.
 *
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
  /** Un abbonamento dei servizi pagato e in regola: attivo e non regalato. */
  abbonamentoPagato: boolean;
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

export function dodiciVoci(s: SegnaliNegozio): DodiciVoci {
  const haSito = pieno(s.sitoWeb);
  const haSocial = s.social.some(pieno);

  const stati: Record<Voce, { stato: StatoVoce; spiegazione: string }> = {
    sito: haSito
      ? { stato: 'si', spiegazione: 'Hai scritto l’indirizzo del tuo sito in «I tuoi canali».' }
      : s.abbonamentoPagato
        ? { stato: 'a_meta', spiegazione: 'Se il tuo abbonamento comprende il sito, scrivi il suo indirizzo in «I tuoi canali»: così conta.' }
        : { stato: 'con_abbonamento', spiegazione: 'La vetrina su MyCity non conta come sito: è una pagina dentro il marketplace. Un sito tuo arriva con l’abbonamento Base.' },
    social: haSocial
      ? { stato: 'si', spiegazione: 'Hai almeno un profilo social in «I tuoi canali».' }
      : s.abbonamentoPagato
        ? { stato: 'a_meta', spiegazione: 'Scrivi i tuoi profili social in «I tuoi canali»: così conta.' }
        : { stato: 'con_abbonamento', spiegazione: 'I post sui social, fatti da noi ogni mese, arrivano con l’abbonamento Base.' },
    servizio_pagato: s.abbonamentoPagato
      ? { stato: 'si', spiegazione: 'Il tuo abbonamento è un servizio online pagato ogni mese.' }
      : { stato: 'con_abbonamento', spiegazione: 'Stare su MyCity è gratis, quindi non conta. Conta un abbonamento pagato, dal Base in su.' },
    vendite_privati: s.haVenduto === true
      ? { stato: 'si', spiegazione: 'Hai già venduto ai cittadini dal marketplace.' }
      : s.haVenduto === null
        ? { stato: 'a_meta', spiegazione: 'Negli ultimi 30 giorni non risultano vendite: conta se hai venduto dal marketplace almeno una volta.' }
        : { stato: 'a_meta', spiegazione: 'Il marketplace vende ai cittadini: conta dal tuo primo ordine.' },
    analisi: { stato: 'si', spiegazione: 'La pagina «Andamento» ti mostra il netto della settimana, i prodotti più visti e le ore di punta.' },
    vendite_un_percento: { stato: 'dipende_da_te', spiegazione: 'Conta se in un anno vendi online almeno l’1% di quello che incassi. Con 150.000 euro di incasso servono 1.500 euro di vendite online.' },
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
