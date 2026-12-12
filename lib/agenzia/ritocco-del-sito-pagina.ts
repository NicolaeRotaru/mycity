import type { ContenutoSito } from './sito-finito/contenuto';

/**
 * «RIFAI» SU UN PEZZO SOLO DEL SITO, COME LO VEDE LA PAGINA — 11/12/2026 (migrazione 999zu).
 *
 * Le parti che servono anche nel browser, senza niente del server: i pezzi che il negozio può far riscrivere, la
 * prima domanda di ogni pezzo con le risposte pronte, la forma dello stato che la rotta
 * /api/seller/sito-generato/ritocco manda, e le frasi del riquadro (components/seller/RitoccoDelSito.tsx). La logica
 * vera sta in lib/agenzia/ritocco-del-sito.ts.
 *
 * I pezzi sono le chiavi vere del contenuto del sito (`ContenutoSito`, sito-finito/contenuto.ts): la copertina tiene
 * insieme occhiello, titolo, frase e colori; i tre momenti il loro titolo, l'introduzione e le tre schede. «Come
 * arrivare» non è un pezzo: sta in «Ti aspettiamo», accanto a indirizzo, telefono e orari, che il sito prende dalla
 * vetrina e l'AD non scrive.
 */

export type Pezzo = 'copertina' | 'momenti' | 'perche' | 'locale' | 'offerta' | 'citta' | 'novita' | 'domande';

type DefinizioneDelPezzo = {
  /** Il nome come lo legge il negozio. */
  nome: string;
  /** Le chiavi del contenuto che il pezzo può cambiare: tutte le altre restano identiche. */
  chiavi: (keyof ContenutoSito)[];
  /** Novità e domande ci sono solo nel sito del Premium (lo standard, sito-finito/standard.ts). */
  soloPremium?: true;
  /** La prima domanda, che fa la pagina appena il negozio sceglie il pezzo. */
  domanda: string;
  /** Da 2 a 4 risposte pronte: toccandone una, finisce nel campo da scrivere. */
  risposte: string[];
};

export const PEZZI: Record<Pezzo, DefinizioneDelPezzo> = {
  copertina: {
    nome: 'la copertina', chiavi: ['occhiello', 'titolo', 'sottotitolo', 'palette'],
    domanda: 'Cosa vuoi cambiare nella copertina?',
    risposte: ['Il titolo', 'La frase sotto il titolo', 'I colori'],
  },
  momenti: {
    nome: 'i tre momenti', chiavi: ['momentiTitolo', 'momentiIntro', 'momenti'],
    domanda: 'Cosa vuoi cambiare nei tre momenti?',
    risposte: ['Un momento non è giusto', 'I testi sono troppo generici', 'I disegni'],
  },
  perche: {
    nome: '«Perché venire»', chiavi: ['perche'],
    domanda: 'Cosa vuoi cambiare in «Perché venire»?',
    risposte: ['Manca un motivo vero', 'Un motivo non è giusto'],
  },
  locale: {
    nome: '«Il locale»', chiavi: ['locale'],
    domanda: 'Cosa vuoi cambiare nel racconto del tuo locale?',
    risposte: ['Il testo non ci somiglia', 'Manca qualcosa del negozio'],
  },
  offerta: {
    nome: '«Cosa offriamo»', chiavi: ['offerta'],
    domanda: 'Cosa vuoi cambiare?',
    risposte: ['Manca un prodotto', 'Un nome è sbagliato', 'La descrizione'],
  },
  citta: {
    nome: '«In città»', chiavi: ['citta'],
    domanda: 'Cosa vuoi cambiare in «In città»?',
    risposte: ['La zona non è giusta', 'I posti vicini'],
  },
  novita: {
    nome: 'le novità', chiavi: ['novita'], soloPremium: true,
    domanda: 'Cosa vuoi cambiare nelle novità del mese?',
    risposte: ['Il testo del mese', 'Racconta un’altra cosa'],
  },
  domande: {
    nome: 'le domande', chiavi: ['domande'], soloPremium: true,
    domanda: 'Cosa vuoi cambiare nelle domande?',
    risposte: ['Una risposta non è giusta', 'Manca una domanda'],
  },
};

export const ORDINE_DEI_PEZZI: Pezzo[] = ['copertina', 'momenti', 'perche', 'locale', 'offerta', 'citta', 'novita', 'domande'];

/** I nomi sui pulsanti della scelta, con la maiuscola. */
export const NOME_SUL_PULSANTE: Record<Pezzo, string> = {
  copertina: 'Copertina (titolo, frase, colori)',
  momenti: 'I tre momenti',
  perche: 'Perché venire',
  locale: 'Il locale',
  offerta: 'Cosa offriamo',
  citta: 'In città',
  novita: 'Novità',
  domande: 'Domande',
};

export const eUnPezzo = (v: unknown): v is Pezzo => typeof v === 'string' && (ORDINE_DEI_PEZZI as string[]).includes(v);

/** I pezzi che un sito ha: novità e domande solo nel Premium. */
export const pezziDelSito = (fascia: string | null | undefined): Pezzo[] => ORDINE_DEI_PEZZI.filter((p) => !PEZZI[p].soloPremium || fascia === 'premium');

const PALETTE_A_PAROLE: Record<string, string> = { crema: 'crema', rosa: 'rosa', verde: 'verde', blu: 'blu', terracotta: 'terracotta', oro: 'oro' };

/** Il testo di oggi di un pezzo, riga per riga, come lo legge il negoziante nella chat. */
export function testoDiOggi(c: ContenutoSito, pezzo: Pezzo): string[] {
  switch (pezzo) {
    case 'copertina':
      return [c.occhiello, c.titolo, c.sottotitolo, `Colori: ${PALETTE_A_PAROLE[c.palette] ?? c.palette}`].filter(Boolean);
    case 'momenti':
      return [c.momentiTitolo, c.momentiIntro, ...c.momenti.map((m) => `${m.titolo}: ${m.testo}`)].filter(Boolean);
    case 'perche':
      return c.perche.map((m) => `${m.titolo}: ${m.testo}`);
    case 'locale':
      return c.locale ? [c.locale.titolo, ...c.locale.paragrafi] : [];
    case 'offerta':
      return c.offerta.map((o) => [`${o.categoria}${o.descrizione ? `: ${o.descrizione}` : ''}`, o.voci.length ? `(${o.voci.join(', ')})` : ''].filter(Boolean).join(' '));
    case 'citta':
      return c.citta ? [c.citta.titolo, ...c.citta.paragrafi, ...(c.citta.vicino.length ? [`Vicino: ${c.citta.vicino.join(', ')}`] : [])] : [];
    case 'novita':
      return c.novita ? [c.novita.titolo, ...c.novita.paragrafi] : [];
    case 'domande':
      return c.domande.map((d) => `${d.domanda} ${d.risposta}`);
  }
}

/** Il no gentile: la stessa frase, scelta da noi e non dall'AD, per ogni richiesta fuori dal pezzo. */
export const fraseFuoriTema = (pezzo: Pezzo) => `Qui posso solo cambiare ${PEZZI[pezzo].nome} del tuo sito.`;

export const FRASI_RITOCCO = {
  spento: 'Cambiare un pezzo solo del sito si accende a breve. Intanto puoi rifare tutto il sito.',
  senzaSito: 'Per cambiare un pezzo serve prima un sito online: genera il sito intero.',
  pezzoNonCe: 'Questo pezzo nel tuo sito non c’è.',
  nessunaDomanda: 'Adesso non c’è una domanda a cui rispondere.',
  vuoto: 'Scrivi cosa vuoi cambiare.',
  troppoLungo: 'Il messaggio è troppo lungo: bastano poche righe.',
  /** La seconda domanda dell'AD non si fa: il ritocco finisce senza cambiare niente. */
  secondaDomanda: 'Non ho capito bene cosa cambiare, quindi ho lasciato il pezzo com’era. Riprova scrivendo in poche parole cosa vuoi.',
  /** Il pezzo riscritto non ha passato i controlli: resta online quello di prima. */
  scartato: 'Ho provato a riscriverlo, ma il testo nuovo non ha passato i nostri controlli: resta quello di prima.',
  nonArrivato: 'La risposta non è arrivata, quindi il pezzo resta com’era.',
  /** Collaudo dell'11/12 (D3): la domanda dell'AD non ha passato i controlli (vuota, o con un dato che non mostriamo). */
  domandaScartata: 'Non sono riuscito a farti una domanda chiara, quindi il pezzo resta com’era. Scrivi di nuovo in poche parole cosa vuoi cambiare.',
  /** Collaudo dell'11/12 (D2): n8n di sicuro non ha preso la richiesta. Non conta da nessuna parte. */
  nonPartito: 'La richiesta non è partita, non conta: riprova tra poco.',
  /** Collaudo dell'11/12 (D1): i pezzi del sito non si leggono. Il sito intero parte solo se il negozio lo sceglie. */
  nonLetto: 'Non riesco a leggere i pezzi del tuo sito adesso. Riprova fra poco, oppure rifai tutto il sito.',
  senzaRisposta: 'La domanda è rimasta senza risposta, quindi il pezzo resta com’era.',
  inLavoro: (pezzo: Pezzo) => `Sto cambiando ${PEZZI[pezzo].nome}: di solito ci vogliono pochi minuti. Puoi chiudere la pagina, quando torni trovi qui la risposta.`,
  fatto: 'Fatto. Il pezzo nuovo è già online.',
} as const;

/** Il messaggio più lungo che il negozio può scrivere. */
export const MESSAGGIO_MASSIMO = 600;

export type ChiScrive = 'pagina' | 'negozio' | 'ad';
export type MessaggioDelRitocco = { chi: ChiScrive; testo: string; il: string };
export type StatoDelPezzo = 'in_corso' | 'domanda' | 'fatto' | 'chiuso';

/** Quello che la pagina riceve dalla rotta del ritocco. Mai i codici dei lavori, mai i motivi tecnici. */
export type StatoDelRitocco = {
  /** Il segno che la risposta è davvero del ritocco (la pagina scarta tutto il resto). */
  tipo: 'ritocco';
  /** Falso prima della 999zu, o se il sito non ha un contenuto da ritoccare: la pagina rifà solo tutto il sito. */
  acceso: boolean;
  /** I pezzi del sito online, col testo di oggi. */
  pezzi: { pezzo: Pezzo; nome: string; oggi: string[] }[];
  /** L'ultimo ritocco, se è ancora aperto o è finito da poco. */
  corrente: null | { pezzo: Pezzo; nome: string; stato: StatoDelPezzo; messaggi: MessaggioDelRitocco[] };
};

/** La lettura del ritocco, se è davvero sua; altrimenti `null` (un'altra risposta, un guasto). */
export function letturaDelRitocco(x: unknown): StatoDelRitocco | null {
  const o = x && typeof x === 'object' ? (x as Record<string, unknown>) : null;
  if (!o || o.tipo !== 'ritocco' || typeof o.acceso !== 'boolean' || !Array.isArray(o.pezzi)) return null;
  return o as unknown as StatoDelRitocco;
}

/** Il ritocco è aperto: l'AD ci lavora, o aspetta la risposta del negozio. */
export const ritoccoAperto = (s: StatoDelRitocco | null | undefined): boolean => !!s?.corrente && (s.corrente.stato === 'in_corso' || s.corrente.stato === 'domanda');
