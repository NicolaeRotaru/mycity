import { LISTINO } from '@/lib/agenzia/preventivo';
import { hrefServizio } from '@/lib/agenzia/indirizzi-servizi';
import { PAGINA_CONTATTI } from '@/lib/agenzia/abbonamento-unico';
import { linkWhatsApp } from '@/lib/contatto-whatsapp';

/**
 * L'UFFICIO DEL NEGOZIO — 08/12/2026.
 *
 * Nicola: «aggiungi l'ufficio dei dipendenti come quello di MyCity, anche dentro la pagina del venditore, con ogni
 * dipendente a sua disposizione, guardando ai servizi che già offriamo e a tutti quelli che ancora non offriamo e
 * che sono molto utili per il nostro target, per risparmiare tantissimo tempo e soldi».
 *
 * Nel Pannello dell'AD l'ufficio mostra i senior nelle loro stanze. Qui il negoziante vede chi lavora per il suo
 * negozio, stanza per stanza:
 *  · AL LAVORO — un servizio che c'è già. «Lo facciamo noi» (foto, social, sito, analisi: il listino) si chiede su
 *    WhatsApp; «lo apri tu» porta alla pagina del pannello dove quel lavoro si fa.
 *  · IN ARRIVO — un servizio che non c'è ancora. Il bottone lo chiede su WhatsApp: è un voto su cosa accendere
 *    prima, non una promessa di data. Le scelte vengono da CONTESTO_BUSINESS.md (ad-mycity): la gerarchia del
 *    valore (soldi nuovi, tempo restituito, clienti nuovi, report in euro) e il canale WhatsApp con l'anteprima.
 *    Dal 7/12/2026 su MyCity entrano solo i negozi di alimentari (registro-fatti, `negozi.ingresso`): le scrivanie in
 *    arrivo servono a loro (prenotazioni delle feste, anti-spreco, temperature), niente appuntamenti da parrucchiere.
 *
 * Al negoziante non si parla di tecnologia: incassi, clienti, tempo (CONTESTO_BUSINESS §2.1). Nessun numero di
 * ore o di euro risparmiati: non abbiamo ancora una misura, e un numero senza fonte non si scrive.
 * La prova: tests/unit/ufficio-del-negozio.test.tsx
 */

export const PERCORSO_UFFICIO = '/seller/ufficio';

export type StanzaId = 'farsi_trovare' | 'vetrina' | 'clienti' | 'conti';

export const STANZE: { id: StanzaId; titolo: string; perche: string }[] = [
  { id: 'farsi_trovare', titolo: 'Farsi trovare', perche: 'Chi ti porta gente in negozio: foto, social, Google, sito.' },
  { id: 'vetrina', titolo: 'Vetrina e vendite', perche: 'Chi tiene in ordine la vetrina e gli ordini.' },
  { id: 'clienti', titolo: 'Clienti', perche: 'Chi tiene i rapporti coi tuoi clienti. I clienti restano tuoi.' },
  { id: 'conti', titolo: 'Conti e carte', perche: 'Chi ti dice quanto incassi e cosa funziona, e tiene in ordine le carte.' },
];

/** «Lo facciamo noi»: un servizio del listino. «Lo apri tu»: una pagina del pannello. */
export type ComeLavora = 'lo_facciamo_noi' | 'lo_apri_tu';

type Comune = {
  id: string;
  ruolo: string;
  stanza: StanzaId;
  /** Cosa fa per il negozio, in una o due frasi. */
  cosaFa: string;
  /** La fatica o la spesa che toglie al negoziante, in parole. */
  tiRisparmia: string;
};

export type DipendenteAlLavoro = Comune & {
  stato: 'al_lavoro';
  come: ComeLavora;
  /** La pagina dove lavora: il servizio del listino, o la pagina del pannello. */
  pagina: string;
  /** Solo per «lo facciamo noi»: il lavoro che si chiede su WhatsApp. */
  richiesta?: string;
};

export type DipendenteInArrivo = Comune & { stato: 'in_arrivo' };

export type Dipendente = DipendenteAlLavoro | DipendenteInArrivo;

export const DIPENDENTI: Dipendente[] = [
  // ── Farsi trovare ────────────────────────────────────────────────────────────────────────────────
  {
    id: 'fotografo', ruolo: 'Il fotografo', stanza: 'farsi_trovare', stato: 'al_lavoro', come: 'lo_facciamo_noi',
    pagina: hrefServizio('foto_video'), cosaFa: LISTINO.foto_video.descrizione,
    tiRisparmia: 'Il fotografo a chiamata e le sere a sistemare le foto col telefono.',
    richiesta: 'foto e video nuovi del negozio e dei prodotti',
  },
  {
    id: 'social', ruolo: 'Il responsabile social e Google', stanza: 'farsi_trovare', stato: 'al_lavoro', come: 'lo_facciamo_noi',
    pagina: hrefServizio('social'), cosaFa: LISTINO.social.descrizione,
    tiRisparmia: 'Le sere a pensare cosa pubblicare e a tenere aggiornata la scheda Google.',
    richiesta: 'i post della settimana e la scheda Google aggiornata',
  },
  {
    id: 'sito', ruolo: 'Il costruttore del sito', stanza: 'farsi_trovare', stato: 'al_lavoro', come: 'lo_facciamo_noi',
    pagina: hrefServizio('sito_web'), cosaFa: LISTINO.sito_web.descrizione,
    tiRisparmia: 'L’agenzia web, i suoi preventivi e l’attesa per ogni modifica.',
    richiesta: 'un sito col nome del mio negozio',
  },
  {
    id: 'storie', ruolo: 'Il cronista', stanza: 'farsi_trovare', stato: 'al_lavoro', come: 'lo_apri_tu',
    pagina: '/seller/stories', cosaFa: 'Una foto e una frase: la storia resta 24 ore e ti tiene in vista sul marketplace.',
    tiRisparmia: 'Preparare un post vero quando vuoi solo dire «oggi c’è il pane caldo».',
  },
  {
    id: 'promozioni', ruolo: 'L’addetto alle promozioni', stanza: 'farsi_trovare', stato: 'al_lavoro', come: 'lo_apri_tu',
    pagina: '/seller/promotions', cosaFa: 'Crei uno sconto e si attiva da solo.',
    tiRisparmia: 'Il cartello da rifare a mano a ogni offerta.',
  },
  {
    id: 'recensioni_google', ruolo: 'Il cacciatore di recensioni', stanza: 'farsi_trovare', stato: 'in_arrivo',
    cosaFa: 'Dopo un acquisto chiede la recensione su Google ai clienti contenti, e ti prepara le risposte da approvare.',
    tiRisparmia: 'Chiedere a ogni cliente, uno per uno, di lasciarti le stelle.',
  },

  // ── Vetrina e vendite ────────────────────────────────────────────────────────────────────────────
  {
    id: 'vetrinista', ruolo: 'Il vetrinista', stanza: 'vetrina', stato: 'al_lavoro', come: 'lo_apri_tu',
    pagina: '/seller/site', cosaFa: 'La tua vetrina su MyCity: dettagli, tema, pagine e menu.',
    tiRisparmia: 'Un negozio chiuso la sera: la vetrina resta aperta e vende.',
  },
  {
    id: 'magazziniere', ruolo: 'Il magazziniere', stanza: 'vetrina', stato: 'al_lavoro', come: 'lo_apri_tu',
    pagina: '/seller/products', cosaFa: 'Tutti i tuoi prodotti in un elenco solo, con prezzi e foto.',
    tiRisparmia: 'Listini su carta e foto sparse nel telefono.',
  },
  {
    id: 'commesso', ruolo: 'Il commesso degli ordini', stanza: 'vetrina', stato: 'al_lavoro', come: 'lo_apri_tu',
    pagina: '/seller/orders', cosaFa: 'Gli ordini online in fila: li prepari, li confermi e li affidi al fattorino.',
    tiRisparmia: 'Ordini persi fra telefonate e foglietti.',
  },
  {
    id: 'banco', ruolo: 'Il registro del banco', stanza: 'vetrina', stato: 'al_lavoro', come: 'lo_apri_tu',
    pagina: '/seller/vendite-al-banco', cosaFa: 'Scrivi quanto incassi al banco giorno per giorno e ritrovi il conto degli ultimi giorni.',
    tiRisparmia: 'Il quaderno dei conti sotto il bancone.',
  },
  {
    id: 'prenotazioni', ruolo: 'Il banco prenotazioni', stanza: 'vetrina', stato: 'in_arrivo',
    cosaFa: 'I clienti prenotano dal telefono il pane delle feste, le torte e i tagli di carne; tu ricevi l’elenco pronto, con l’ora del ritiro.',
    tiRisparmia: 'Il quaderno delle prenotazioni e le telefonate per segnarle.',
  },
  {
    id: 'anti_spreco', ruolo: 'L’addetto anti-spreco', stanza: 'vetrina', stato: 'in_arrivo',
    cosaFa: 'A fine giornata mette in vendita quello che resta, in una box a prezzo ridotto da ritirare in negozio.',
    tiRisparmia: 'La merce buttata a fine giornata.',
  },

  // ── Clienti ──────────────────────────────────────────────────────────────────────────────────────
  {
    id: 'responsabile_clienti', ruolo: 'Il responsabile clienti', stanza: 'clienti', stato: 'al_lavoro', come: 'lo_apri_tu',
    pagina: '/seller/customers', cosaFa: 'L’elenco di chi ha comprato da te. I clienti sono tuoi, non nostri.',
    tiRisparmia: 'La rubrica dei clienti tenuta a mano.',
  },
  {
    id: 'centralinista', ruolo: 'Il centralinista', stanza: 'clienti', stato: 'al_lavoro', come: 'lo_apri_tu',
    pagina: '/messages', cosaFa: 'Le domande che i clienti ti scrivono dalla scheda dei prodotti, in un posto solo.',
    tiRisparmia: 'Le domande sparse fra telefono, social e messaggi.',
  },
  {
    id: 'custode_recensioni', ruolo: 'Il custode delle recensioni', stanza: 'clienti', stato: 'al_lavoro', come: 'lo_apri_tu',
    pagina: '/seller/reviews', cosaFa: 'Cosa pensano i clienti del tuo negozio, recensione per recensione.',
    tiRisparmia: 'Scoprire troppo tardi che un cliente non era contento.',
  },
  {
    id: 'centralino_whatsapp', ruolo: 'Il centralino su WhatsApp', stanza: 'clienti', stato: 'in_arrivo',
    cosaFa: 'Risponde alle domande che tornano sempre (orari, se c’è un prodotto, quanto costa) e ti passa solo quelle nuove, con la risposta pronta da approvare.',
    tiRisparmia: 'Il telefono che squilla mentre servi al banco.',
  },
  {
    id: 'richiamo_clienti', ruolo: 'Chi richiama i clienti', stanza: 'clienti', stato: 'in_arrivo',
    cosaFa: 'Scrive ai clienti che non passano da un po’, solo a chi ha detto sì ai messaggi, con un testo che approvi tu.',
    tiRisparmia: 'I clienti che smettono di venire senza che te ne accorga.',
  },
  {
    id: 'clienti_fissi', ruolo: 'Il commesso dei clienti fissi', stanza: 'clienti', stato: 'in_arrivo',
    cosaFa: 'Ogni settimana manda su WhatsApp ai clienti abituali la loro spesa di sempre: confermano con un sì e tu la prepari.',
    tiRisparmia: 'Le telefonate per prendere gli stessi ordini ogni settimana.',
  },

  // ── Conti e carte ────────────────────────────────────────────────────────────────────────────────
  {
    id: 'cassiere', ruolo: 'Il cassiere', stanza: 'conti', stato: 'al_lavoro', come: 'lo_apri_tu',
    pagina: '/seller/earnings', cosaFa: 'Gli incassi veri dei tuoi ordini e a che punto sono i bonifici.',
    tiRisparmia: 'Le telefonate per sapere quando arriva il bonifico.',
  },
  {
    id: 'analista', ruolo: 'L’analista', stanza: 'conti', stato: 'al_lavoro', come: 'lo_facciamo_noi',
    pagina: hrefServizio('analisi'), cosaFa: LISTINO.analisi.descrizione,
    tiRisparmia: 'Il consulente a pagamento e le ore a indovinare cosa funziona.',
    richiesta: 'l’analisi di come va il negozio',
  },
  {
    id: 'ragioniere_lunedi', ruolo: 'Il ragioniere del lunedì', stanza: 'conti', stato: 'in_arrivo',
    cosaFa: 'Ogni lunedì un messaggio su WhatsApp: quanto hai incassato, quanti clienti, quanti ordini. In euro, senza grafici.',
    tiRisparmia: 'Le sere a fare i conti per capire com’è andata la settimana.',
  },
  {
    id: 'buoni_welfare', ruolo: 'L’addetto a buoni welfare e carte regalo', stanza: 'conti', stato: 'in_arrivo',
    cosaFa: 'Porta nel tuo negozio i buoni welfare che le aziende danno ai dipendenti e la carta regalo dei negozi di Piacenza.',
    tiRisparmia: 'Vedere i buoni dei tuoi clienti spesi nei centri commerciali e sui grandi siti.',
  },
  {
    id: 'haccp', ruolo: 'Il responsabile delle temperature', stanza: 'conti', stato: 'in_arrivo',
    cosaFa: 'Ti ricorda di segnare le temperature di frigo e vetrine e tiene in ordine il registro dei controlli (HACCP), pronto da mostrare.',
    tiRisparmia: 'I fogli delle temperature compilati a mano e la corsa a cercarli quando arriva il controllo.',
  },
  {
    id: 'contributi', ruolo: 'Il cacciatore di contributi', stanza: 'conti', stato: 'in_arrivo',
    cosaFa: 'Ti dice a quali contributi e voucher della Camera di Commercio ha diritto il negozio, e ti prepara le carte.',
    tiRisparmia: 'I soldi che spettano al negozio e che nessuno chiede.',
  },
];

export const alLavoro = (): DipendenteAlLavoro[] => DIPENDENTI.filter((d): d is DipendenteAlLavoro => d.stato === 'al_lavoro');
export const inArrivo = (): DipendenteInArrivo[] => DIPENDENTI.filter((d): d is DipendenteInArrivo => d.stato === 'in_arrivo');

/** I dipendenti di una stanza: prima chi è al lavoro, poi le scrivanie in arrivo. */
export function dipendentiDellaStanza(stanza: StanzaId): Dipendente[] {
  const qui = DIPENDENTI.filter((d) => d.stanza === stanza);
  return [...qui.filter((d) => d.stato === 'al_lavoro'), ...qui.filter((d) => d.stato === 'in_arrivo')];
}

/** Il nome che il preventivo mette quando il negozio non l'ha scritto (lib/agenzia/abbonamento-unico.ts). */
const NOME_DI_RIPIEGO = 'La tua attività';

/**
 * Come si presenta il negozio nel messaggio: col nome; senza nome con l'email dell'account (basta a Nicola per
 * trovarlo in Admin → Utenti, come in messaggioPerAttivare); senza niente, solo il saluto.
 */
function presentazione(attivita?: string | null, email?: string | null): string {
  const nome = (attivita ?? '').trim();
  if (nome && nome !== NOME_DI_RIPIEGO) return `Ciao, sono ${nome}`;
  const e = (email ?? '').trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 254) return `Ciao, sono il negozio iscritto a MyCity con l’email ${e}`;
  return 'Ciao';
}

/** Il messaggio già scritto che parte su WhatsApp quando il negoziante chiama un dipendente. */
export function messaggioAlDipendente(d: Dipendente, attivita?: string | null, email?: string | null): string {
  const chi = presentazione(attivita, email);
  if (d.stato === 'in_arrivo') return `${chi}: nel mio ufficio MyCity vorrei subito «${d.ruolo}». Quando si può accendere?`;
  return `${chi}: vorrei chiedere un lavoro a «${d.ruolo}»: ${d.richiesta ?? 'mi serve una mano'}.`;
}

/** Il dipendente si chiama su WhatsApp. Senza un numero vero, la pagina pubblica dei Contatti: mai un link nel vuoto. */
export function chiamaIlDipendente(
  numero: string | null | undefined,
  d: Dipendente,
  attivita?: string | null,
  email?: string | null,
): { href: string; esterno: boolean } {
  const wa = linkWhatsApp(numero, messaggioAlDipendente(d, attivita, email));
  return wa ? { href: wa, esterno: true } : { href: PAGINA_CONTATTI, esterno: false };
}

/** Chi si può chiamare su WhatsApp: le scrivanie in arrivo e i servizi che facciamo noi. Gli altri si aprono. */
export const siChiama = (d: Dipendente): boolean => d.stato === 'in_arrivo' || d.come === 'lo_facciamo_noi';
