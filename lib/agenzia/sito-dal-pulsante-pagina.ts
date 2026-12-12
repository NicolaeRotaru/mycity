/**
 * IL SITO DAL PULSANTE, COME LO VEDE LA PAGINA «SITO WEB» — 09/12/2026 (migrazione 999zt).
 *
 * Le parti che servono anche nel browser, senza niente del server: la forma dello stato che la rotta
 * /api/seller/sito-generato manda, e le frasi del riquadro (components/seller/GeneraIlSito.tsx). La logica vera
 * sta in lib/agenzia/sito-dal-pulsante.ts.
 */

export type StatoDellaRichiesta = 'da_collegare' | 'in_corso' | 'pronto' | 'errore';

/** Quello che la pagina «Sito web» riceve. Mai il codice del lavoro, mai il motivo tecnico. */
export type StatoPerIlNegozio = {
  /** Falso prima della 999zt: la pagina non mostra il pulsante. */
  acceso: boolean;
  /** Falso se il negozio non può usare il pulsante (sito dall'ordine, negozio sospeso…): `perche` dice il motivo. */
  puoGenerare: boolean;
  perche: string | null;
  stato: 'nessuno' | StatoDellaRichiesta;
  /** C'è un sito online del pulsante (anche mentre l'AD ne scrive uno nuovo, o dopo che il nuovo è andato storto). */
  online: boolean;
  indirizzo: string | null;
  onlineDal: string | null;
  /** Perché l'ultima richiesta non è arrivata, in parole semplici. */
  motivo: string | null;
  abbonato: boolean;
  pagine: number;
  /**
   * `null` se il conto non si legge: la pagina non lo mostra, il tetto lo tiene comunque il database.
   * `usati`/`tetto`/`rimasti`: il mese del negozio. Con l'abbonamento `tetto` e `rimasti` sono `null`: il mese non ha
   * tetto (Nicola, 10/12/2026: «nell'abbonamento invece sono illimitate»). `oggiCePosto`: i siti del giorno di tutti.
   * `provatiOggi` su `tettoOggi`: le pressioni del negozio oggi, restituite comprese (Nicola, 10/12 alle 13:14: al
   * massimo 3, anche per gli abbonati).
   */
  conto: { usati: number; tetto: number | null; rimasti: number | null; oggiCePosto: boolean; provatiOggi: number; tettoOggi: number } | null;
};

/**
 * Regola del 10/12 alle 11:57 (Nicola): una pressione conta solo se il sito arriva. Ogni motivo di una corsa finita
 * senza sito lo dice con la stessa frase, sul server (che la scrive in `sito_errore`) e nel riquadro.
 * Quinto collaudo (M4): diceva anche «puoi riprovare», e col giorno pieno il riquadro mostrava insieme «puoi
 * riprovare», il pulsante spento e «riprova domani». Adesso il motivo dice solo il fatto; se e quando si può
 * riprovare lo dice una riga sola sotto il pulsante (`fraseDelConto`).
 */
export const NON_CONTATO = 'Questa volta non conta nel tuo mese.';

/**
 * I motivi di una richiesta andata storta, in parole semplici e senza sigle (collaudo del 10/12). Sono gli unici
 * testi che finiscono in `sito_errore`: il motivo tecnico resta nei log del server, così non arriva al negozio e
 * non esce nemmeno con «scarica i miei dati». La pagina li mostra così come sono. Tutti dicono che il sito non è
 * arrivato e che non conta (`NON_CONTATO`): il database ha già restituito la pressione del mese.
 */
export const MOTIVI = {
  nonPartito: `Il sito non è partito: il servizio che lo scrive in questo momento non risponde. ${NON_CONTATO}`,
  // Sesto collaudo (B-m5): i dati del negozio che non si leggono, un lavoro oltre i 60 KB del flusso 14 o il
  // collegamento con l'AD non acceso sono guasti nostri, non «il servizio non risponde», e riprovare non li
  // risolve: la frase non lo chiede. Il server li scrive nel log degli errori (logger.error).
  nostro: `Il sito non è partito per un problema nostro, non tuo. ${NON_CONTATO}`,
  // Quinto collaudo: «un telefono o un orario che non ci hai dato» ingannava. Il controllo (`sitoDallaRisposta`,
  // sito-dell-ordine-ad.ts) scarta QUALUNQUE prezzo, contatto, orario, indirizzo web o nome di persona, anche se
  // il negozio ce l'ha dato: online senza anteprima non va niente di questo.
  // Lo stesso motivo vale per una risposta senza la forma giusta: «non ha passato i nostri controlli» è vero in
  // tutti e due i casi, l'esempio dice cosa guardiamo.
  nonAmmesso: `Il sito nuovo non ha passato i nostri controlli e non l’abbiamo messo online: un prezzo, un telefono, un orario o il nome di una persona non li pubblichiamo mai in automatico. ${NON_CONTATO}`,
  // Ottavo collaudo (B m-3): il sito scartato perché l'AD ci ha copiato il codice interno della richiesta. Con la frase
  // di `nonAmmesso` il negozio leggeva «un prezzo, un telefono, un orario… non li pubblichiamo» e poteva togliere dati
  // buoni dalla vetrina. Il motivo è nostro: la frase lo dice, e dice che i suoi dati vanno bene.
  codiceInterno: `Il sito nuovo conteneva un nostro codice interno, che online non deve andare, e non l’abbiamo pubblicato. Non dipende dai dati della tua vetrina. ${NON_CONTATO}`,
  nonFinito: `Il sito nuovo non è arrivato. ${NON_CONTATO}`,
  fuoriTempo: `Il sito nuovo non è arrivato in tempo. ${NON_CONTATO}`,
  // 11/12/2026 — «Rifai» su un pezzo solo (lib/agenzia/ritocco-del-sito.ts, migrazione 999zu): l'AD ha detto che la
  // richiesta non riguarda il pezzo, o ha fatto una seconda domanda. Il pezzo resta com'era e la pressione torna.
  ritoccoNonFatto: `Il pezzo del sito non è cambiato: resta online com’era. ${NON_CONTATO}`,
  ritoccoSenzaRisposta: `La domanda sul sito è rimasta senza risposta: il sito resta com’era. ${NON_CONTATO}`,
  // Collaudo dell'11/12 (D4): dopo un ritocco i motivi parlano del PEZZO, non del «sito nuovo» (che non c'era).
  ritoccoNonAmmesso: `Il pezzo nuovo non ha passato i nostri controlli e non l’abbiamo messo online: un prezzo, un telefono, un orario o il nome di una persona non li pubblichiamo mai in automatico. Il sito resta com’era. ${NON_CONTATO}`,
  ritoccoCodiceInterno: `Il pezzo nuovo conteneva un nostro codice interno, che online non deve andare, e non l’abbiamo pubblicato. Non dipende dai dati della tua vetrina. ${NON_CONTATO}`,
  ritoccoNonArrivato: `Il pezzo nuovo non è arrivato: il sito resta com’era. ${NON_CONTATO}`,
  // Ricollaudo dell'11/12 sera (minore): n8n che non prende il ritocco diceva «Il sito non è partito». Si parla del pezzo.
  // Come `nonPartito` e `nostro`: la corsa si rimette e non conta da nessuna parte.
  ritoccoNonPartito: `Il pezzo nuovo non è partito: il servizio che lo scrive in questo momento non risponde. Il sito resta com’era. ${NON_CONTATO}`,
  ritoccoNostro: `Il pezzo nuovo non è partito per un problema nostro, non tuo. Il sito resta com’era. ${NON_CONTATO}`,
} as const;

/**
 * Decimo collaudo (B m-1): l'abbonato non ha un tetto al mese, e «Questa volta non conta nel tuo mese» per lui non vuol
 * dire niente. Il motivo scritto in `sito_errore` resta lo stesso per tutti; il riquadro lo chiude con la frase giusta
 * per l'abbonato. Quando la corsa non è partita (`nonPartito`, `nostro`) non conta da nessuna parte. Quando è partita
 * e il sito non è arrivato, la pressione resta fra le 3 di oggi.
 */
export const NON_CONTATO_ABBONATO = {
  nonPartita: 'Questa volta non conta, nemmeno fra le 3 volte di oggi.',
  restituita: 'Con l’abbonamento non hai un tetto al mese: questa volta conta solo fra le 3 di oggi.',
} as const;

/** Il motivo (o l'avviso del pulsante) come lo legge il negozio: per l'abbonato, senza il «tuo mese» che non ha. */
export function motivoDaMostrare(testo: string | null, abbonato: boolean): string | null {
  if (!testo || !abbonato || !testo.endsWith(NON_CONTATO)) return testo;
  const nonPartita = testo === MOTIVI.nonPartito || testo === MOTIVI.nostro || testo === MOTIVI.ritoccoNonPartito || testo === MOTIVI.ritoccoNostro;
  return `${testo.slice(0, -NON_CONTATO.length)}${nonPartita ? NON_CONTATO_ABBONATO.nonPartita : NON_CONTATO_ABBONATO.restituita}`;
}

/** Il motivo da mostrare per quello che sta in `sito_errore`: uno dei MOTIVI, o il più generico. */
export function motivoPerIlNegozio(errore: string | null | undefined): string | null {
  const e = (errore ?? '').trim();
  if (!e) return null;
  return (Object.values(MOTIVI) as string[]).includes(e) ? e : MOTIVI.nonFinito;
}

/**
 * Le frasi fisse del pulsante, in un posto solo: il server le manda (MESSAGGI, sito-dal-pulsante.ts) e il riquadro
 * le riconosce. Quinto collaudo: una risposta del pulsante che non è nostra (il 429 o il 503 del middleware) usciva
 * col suo testo tecnico; adesso il riquadro mostra solo le frasi di qui (`avvisoDelPulsante`).
 */
export const FRASI = {
  spento: 'Il pulsante per generare il sito si accende a breve.',
  guasto: 'Non riesco a generare il sito adesso. Riprova fra poco.',
  nonApprovato: 'Il sito si genera quando il tuo negozio è approvato.',
  negozioFermo: 'Il tuo negozio in questo momento non è attivo, quindi il sito non si può generare. Scrivici dall’Aiuto.',
  // Sesto collaudo (B-m7): diceva «lo trovi in questa pagina», ma il riquadro si vede solo quando la pagina NON mostra
  // il lavoro dell'ordine (per esempio se la sua lettura non riesce): lì il sito non c'era.
  // Settimo collaudo (B-m-c): «non da questo pulsante» si leggeva dove di pulsanti non ce n'è nessuno.
  dallOrdine: 'Il tuo sito lo prepariamo noi, insieme al tuo abbonamento.',
  senzaNome: 'Prima scrivi il nome del tuo negozio nel profilo: il sito parte da lì.',
  soloNegozi: 'Il sito si genera solo per un negozio.',
  /** Il freno del middleware (6 pressioni al minuto): solo nel riquadro. */
  troppiClic: 'Hai premuto tante volte di fila: aspetta un minuto e riprova.',
  /**
   * Sesto collaudo (B-m1): la sessione scaduta (401), alla pressione o alla lettura. Prima il riquadro spariva senza
   * dire niente, e il negozio non sapeva perché il pulsante non c'era più.
   */
  sessioneScaduta: 'La tua sessione è scaduta: rientra e riprova.',
  /**
   * Decimo collaudo (B M-2): l'abbonamento non si legge. Non decide né «gratis» né «abbonato», e la corsa non parte:
   * con la versione sbagliata il database fermerebbe un abbonato al decimo sito del mese.
   */
  abbonamentoNonLetto: 'Non riesco a leggere il tuo abbonamento adesso: riprova fra poco.',
} as const;

/** Ogni quanto la pagina ricontrolla mentre l'AD scrive: fra i 20 e i 30 secondi chiesti, 21 è di Fibonacci. */
export const CONTROLLO_OGNI_MS = 21_000;

/** Il tetto del giorno (somma di tutti i negozi): la stessa frase nella risposta del pulsante e nel riquadro. */
export const OGGI_FINITO = 'Oggi i siti sono finiti: riprova domani.';

const volte = (n: number) => (n === 1 ? '1 volta' : `${n} volte`);

/**
 * Il tetto del negozio nel giorno (Nicola, 10/12 alle 13:14: 3 pressioni, restituite comprese): la stessa frase
 * nella risposta del pulsante e nel riquadro, diversa da quella del giorno di tutti.
 */
export const fraseTettoNegozio = (provati: number) => `Oggi hai già provato ${volte(provati)}: riprova domani.`;

/**
 * I tetti del mese (Nicola, 10/12/2026: «tieni 10 modifiche al mese gratis e nell'abbonamento invece sono
 * illimitate»): 10 siti con la versione gratis; con l'abbonamento, attivo o col pagamento in ritardo, nessun tetto
 * del mese (`null`; prima erano 20). Li tiene il database (`sito_dal_pulsante_tetti`, migrazione 999zt): questa
 * copia serve solo alla frase quando il conto non si legge, e una prova la tiene uguale alla migrazione. Restano
 * uguali per tutti, abbonati compresi, i 10 siti al giorno in tutto e le 3 pressioni al giorno per negozio.
 */
export const TETTO_DEL_MESE = { gratis: 10, abbonato: null } as const;
export const tettoDelMese = (abbonato: boolean): number | null => (abbonato ? TETTO_DEL_MESE.abbonato : TETTO_DEL_MESE.gratis);

/**
 * Il tetto del mese: la stessa frase nella risposta del pulsante e nel conto del riquadro. Quinto collaudo: diceva
 * il tetto al posto delle volte fatte, e a un abbonato tornato alla versione gratis con 15 siti nel mese diceva
 * «hai già fatto il sito 10 volte». Adesso dice le volte vere e il massimo, separati.
 */
export const fraseTettoMese = (usati: number, tetto: number, abbonato: boolean) =>
  `Questo mese hai già fatto il sito ${volte(usati)}: il massimo ${abbonato ? 'dell’abbonamento' : 'della versione gratis'} è ${tetto}. Dal primo del mese prossimo puoi rifarlo.`;

/**
 * Il pulsante è fermo: il mese del negozio gratis, i suoi 3 di oggi o i siti del giorno di tutti sono finiti.
 * L'abbonato non ha il mese (`rimasti` è `null`): lo fermano solo i due tetti del giorno.
 */
export const pulsanteFermo = (conto: StatoPerIlNegozio['conto']): boolean =>
  !!conto && ((conto.rimasti !== null && conto.rimasti <= 0) || conto.provatiOggi >= conto.tettoOggi || !conto.oggiCePosto);

/**
 * La riga sotto il pulsante: UNA frase sola su cosa si può fare adesso (quinto collaudo, M4). Se il pulsante è
 * fermo dice il primo motivo (il mese, poi i 3 del negozio, poi il giorno di tutti), altrimenti «Puoi rifarlo
 * ancora 9 volte su 10 questo mese». `null` se il conto non si legge.
 * L'abbonato non ha un tetto del mese (Nicola, 10/12/2026): la sua riga non dice «N volte su M questo mese», dice
 * il vero, «Con l'abbonamento puoi rifarlo quando vuoi, fino a 3 volte al giorno».
 */
export function fraseDelConto(s: Pick<StatoPerIlNegozio, 'conto' | 'online' | 'abbonato'>): string | null {
  if (!s.conto) return null;
  const { usati, rimasti, tetto, provatiOggi, tettoOggi, oggiCePosto } = s.conto;
  if (rimasti !== null && tetto !== null && rimasti <= 0) return fraseTettoMese(usati, tetto, s.abbonato);
  if (provatiOggi >= tettoOggi) return fraseTettoNegozio(provatiOggi);
  if (!oggiCePosto) return OGGI_FINITO;
  const fare = s.online ? 'rifarlo' : 'generarlo';
  if (rimasti === null || tetto === null) return `Con l’abbonamento puoi ${fare} quando vuoi, fino a ${volte(tettoOggi)} al giorno.`;
  // Ogni numero col suo metro: «9 volte su 10», non «9 volte».
  return `Puoi ${fare} ancora ${volte(rimasti)} su ${tetto} questo mese.`;
}

/**
 * Il testo del pulsante: «Riprova» dopo un errore, «Rifai il sito» se un sito c'è, altrimenti «Genera il mio sito».
 * Dopo un guasto nostro (`MOTIVI.nostro`, e `MOTIVI.ritoccoNostro` per un ritocco) non «Riprova»: riprovare non lo
 * risolve (sesto collaudo, B-m5; ricollaudo dell'11/12 sera).
 */
export function testoDelPulsante(s: Pick<StatoPerIlNegozio, 'stato' | 'online' | 'motivo'>): string {
  const guastoNostro = s.motivo === MOTIVI.nostro || s.motivo === MOTIVI.ritoccoNostro;
  if (s.motivo && !guastoNostro && (s.stato === 'errore' || s.stato === 'da_collegare')) return 'Riprova';
  return s.online ? 'Rifai il sito' : 'Genera il mio sito';
}

/** Mentre l'AD scrive la pagina ricontrolla da sola; poi si ferma. */
export const ogniQuantoRicontrollare = (s: Pick<StatoPerIlNegozio, 'stato'> | null | undefined): number | false =>
  s?.stato === 'in_corso' ? CONTROLLO_OGNI_MS : false;

const ORA_DI_PIACENZA = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Rome', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});
/** L'ora che segna l'orologio di Piacenza in un istante, scritta come se fosse in UTC (per fare i conti). */
function orologioDiPiacenza(t: number): number {
  const p = Object.fromEntries(ORA_DI_PIACENZA.formatToParts(t).map((x) => [x.type, Number(x.value)])) as Record<string, number>;
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) + (((t % 1000) + 1000) % 1000);
}

/**
 * Quanto manca alla prossima mezzanotte di Piacenza, in millisecondi. Col cambio dell'ora nella notte (fine marzo,
 * fine ottobre) la notte dura 23 o 25 ore: si corregge con la differenza fra l'ora di Piacenza di adesso e di allora.
 */
export function finoAMezzanottePiacenza(adesso: number): number {
  const ora = orologioDiPiacenza(adesso);
  const mezzanotte = (Math.floor(ora / 86_400_000) + 1) * 86_400_000;
  const prova = adesso + (mezzanotte - ora);
  return prova - (orologioDiPiacenza(prova) - prova - (ora - adesso)) - adesso;
}

/** Dopo la mezzanotte di Piacenza la pagina aspetta qualche secondo prima di rileggere: l'orologio del server non è il suo. */
export const MARGINE_DOPO_MEZZANOTTE_MS = 5_000;

/**
 * Ogni quanto rileggere, guardando tutta la lettura del riquadro. Quinto collaudo (M1): una lettura fallita durante
 * l'attesa lasciava lo stato vuoto, il controllo si spegneva e «Riprova fra poco» non era vero. Adesso, se lo stato
 * non si legge, la pagina riprova da sola ogni 21 secondi finché torna.
 * Sesto collaudo (B-m4): col pulsante fermo (i 3 di oggi, i siti del giorno di tutti, o il mese) la pagina aperta
 * restava su «riprova domani» col pulsante spento anche il giorno dopo. Adesso rilegge da sola poco dopo la
 * mezzanotte di Piacenza, quando i conti del database ripartono (il mese, il primo del mese).
 */
export const ogniQuantoRileggere = (
  l: { stato: (Pick<StatoPerIlNegozio, 'stato'> & Partial<Pick<StatoPerIlNegozio, 'conto'>>) | null } | null | undefined,
  adesso: number = Date.now(),
): number | false => {
  if (l && !l.stato) return CONTROLLO_OGNI_MS;
  if (l?.stato?.stato === 'in_corso') return CONTROLLO_OGNI_MS;
  if (l?.stato && pulsanteFermo(l.stato.conto ?? null)) return finoAMezzanottePiacenza(adesso) + MARGINE_DOPO_MEZZANOTTE_MS;
  return false;
};

/**
 * Settimo collaudo (M2): dopo una lettura caduta la pagina riprova ogni 21 secondi, qualunque fosse l'ultima lettura
 * buona. Prima, se l'ultima lettura buona diceva «nessun sito», il controllo si spegneva: con la risposta della
 * pressione persa, il riquadro restava su «Genera il mio sito» anche dopo che la rete era tornata.
 */
export const ogniQuantoRiprovare = (
  l: Parameters<typeof ogniQuantoRileggere>[0],
  fallita: boolean,
  adesso: number = Date.now(),
): number | false => (fallita ? CONTROLLO_OGNI_MS : ogniQuantoRileggere(l, adesso));

const ORA_DEL_TENTATIVO = new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit', second: '2-digit' });
/**
 * Settimo collaudo (B-m-d): con n8n spento «Riprova» lasciava lo schermo uguale a prima, e il negozio non sapeva se
 * aveva riprovato davvero. Sotto il pulsante si scrive l'ora dell'ultimo tentativo, coi secondi: due tentativi nello
 * stesso minuto si distinguono.
 */
export const fraseDelTentativo = (t: number): string => `Ultimo tentativo alle ${ORA_DEL_TENTATIVO.format(t)}.`;

/**
 * Settimo collaudo (m-a, m-e) — Le frasi sotto «Questo ce l'hai già», nella pagina «Sito web», quando il sito è
 * quello del pulsante o il riquadro del pulsante è visibile:
 *  · il riquadro sta scrivendo un sito nuovo: lo dice (prima: «Se vuoi rifarlo, lo fai dal riquadro», senza pulsante);
 *  · il riquadro ha il pulsante acceso: si rifà da lì;
 *  · il sito è del pulsante ma il riquadro non lo offre (la lettura non riesce, il negozio non è approvato, il
 *    pulsante è fermo): di che sito si parla. Prima diceva «Dalla tua vetrina risulta a posto», ma nella vetrina non c'è.
 */
export const GIA_A_POSTO = {
  inCorso: 'Il sito nuovo è in preparazione: lo vedi nel riquadro qui sopra.',
  rifallo: 'Se vuoi rifarlo, lo fai dal riquadro qui sopra.',
  delPulsante: 'È il sito che hai generato con il pulsante «Genera il mio sito».',
  // Ottavo collaudo (B m-2): nel link pubblico il riquadro del pulsante non c'è. Si rifà dalla pagina del pannello.
  // Nono collaudo (B m-1): il link non sa se lì il pulsante è acceso, fermo per i tetti o in preparazione. Dice dove
  // sta il pulsante, non che adesso si può rifare.
  // Decimo collaudo (B m-2): «il pulsante per rifarlo è lì» era falso per il negozio tornato in attesa, che in quella
  // pagina il pulsante non ce l'ha. La frase non promette un pulsante: dice dove si legge se e quando si può rifare.
  dalPannello: 'La pagina «Sito web» del tuo pannello MyCity dice se e quando si può rifare.',
} as const;

/** Settimo collaudo (B-m-b): la sessione scaduta porta a rientrare, e dopo l'accesso si torna alla stessa pagina. */
export const percorsoPerRientrare = (percorso: string): string => `/sign-in?returnTo=${encodeURIComponent(percorso)}`;

/** Le frasi fisse che il riquadro mostra così come arrivano dal pulsante. */
const FRASI_NOSTRE: ReadonlySet<string> = new Set<string>([...Object.values(FRASI), ...Object.values(MOTIVI), OGGI_FINITO]);

/**
 * L'avviso dopo una pressione non riuscita, in parole semplici (quinto collaudo). Il 409 è sempre del pulsante (i
 * tetti, chi non può premere): la sua frase passa. Il 429 è il freno del middleware. Ogni altra risposta passa solo
 * se è una delle frasi fisse; un testo che non è nostro (il 503 del middleware, un errore di Next) diventa «non
 * riesco adesso». Il 401 e il 403 non arrivano qui: il riquadro si nasconde, come per la lettura.
 */
export function avvisoDelPulsante(codice: number, messaggio: string | null | undefined): string {
  const m = (messaggio ?? '').trim();
  if (codice === 409 && m) return m;
  if (codice === 429) return FRASI.troppiClic;
  return FRASI_NOSTRE.has(m) ? m : FRASI.guasto;
}
