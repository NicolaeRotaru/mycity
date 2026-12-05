import { describe, it, expect } from 'vitest';
import { fraseMostrabile } from '@/lib/agenzia/rapporto';
import { analisiDallaRisposta, partiDaScrivere } from '@/lib/agenzia/analisi-dell-ordine-ad';
import { sitoDallaRisposta } from '@/lib/agenzia/sito-dell-ordine-ad';

/**
 * UN VOTO DETTO SENZA LA PAROLA «GOOGLE» — difetti del sito del 4/12.
 *
 * Il controllo comune delle frasi (`fraseMostrabile`, usato da sintesi e parti dell'analisi all'avvio, dal piano e dalla
 * bozza del sito) fermava «4,6 su 5 su Google» ma lasciava passare «una media di 4,5 stelle fra i clienti», «5 stelle»,
 * «★★★★★», «230 opinioni»: un voto letto su Google arrivava sulla pagina del titolare (parere legale del 26/11).
 * Le stelle di un albergo («a 4 stelle», «Hotel 4 stelle»), le stelle Michelin e i nomi propri restano: una frase
 * scartata fa cadere tutta la bozza del sito dell'AD.
 */

// Come la chiamano l'analisi, il piano e il sito: nessun limite di lunghezza, conta solo cosa dice la frase.
const mostrabile = (t: string) => fraseMostrabile(t, 1, 10_000);

const VOTI = [
  'Il locale ha una media di 4,5 stelle fra i clienti.',
  '5 stelle',
  '★★★★★',
  '230 opinioni',
  'quattro stelle e mezzo',
  'cinque stelle piene',
  '230 voti',
  '5 stelline',
  '9 su 10',
  'duecento recensioni',
  'hotel da 4 stelle su 5',
  'L’albergo ha una media di 4 stelle.',
  'L’hotel è votato a 5 stelle',
  '4,6 su 5 su Google',
  'I clienti gli danno 5 stelle quasi sempre.',
  `Il giudizio dei clienti è ${'⭐\uFE0F'.repeat(4)} da mesi.`,
  'I clienti lo votano 4/5 in media da un anno.',
  'I clienti danno 5⭐ alla colazione.',
];

const LECITE = [
  '1 stella Michelin',
  'Colazione a 5 stelle',
  'Il concorrente più vicino è il Bar Le 3 Stelle, in piazza.',
  'Una serata speciale in centro 🌟 per tutta la famiglia.',
  'Settimana 4 valutazione dei risultati',
  'Il voto del 25/5 per le comunali',
  'L’Hotel Roma a 4 stelle',
  'albergo diffuso a 3 stelle',
  'Il locale a 3 stelle accoglie chi arriva in città per lavoro.',
  // Frasi delle prove e dei dati di sempre, che devono restare.
  'Hotel 4 stelle aperti a Natale',
  'hotel 4 stelle piacenza',
  'Festa dei lavoratori 1/5 in Piazza Cavalli',
  'Contributi per il commercio, domande entro il 31/5',
  '3 post al mese con le stelle di Natale in vetrina',
  'Aperto dal 1985, risponde a tutte le recensioni',
  'Rispondere a una recensione negativa con calma',
  'Gli alberghi a 4 e 5 stelle della zona puntano sui turisti.',
  'Pubblicare 4/5 post a settimana nel periodo delle feste.',
  'Tre stelle di Natale in vetrina per le feste.',
  'Categoria: 4 stelle superior, nel centro storico.',
];

describe('il controllo comune delle frasi ferma anche i voti detti senza «Google»', () => {
  it.each(VOTI)('si scarta: %s', (t) => {
    expect(mostrabile(t)).toBeNull();
  });

  it.each(LECITE)('resta: %s', (t) => {
    expect(mostrabile(t)).toBe(t);
  });
});

describe('le frasi vere dell’analisi e della bozza del sito non cadono', () => {
  const analisi = (sintesi: string) => ({
    sintesi: [sintesi],
    parti: partiDaScrivere('base').map((parte) => ({ parte, frasi: ['Lo leggiamo insieme alla prima visita.'], fonti: [] as string[] })),
    prime_mosse: [
      { cosa: 'Sistemare la vetrina su MyCity', perche: 'è la prima cosa che vede chi cerca un albergo in zona' },
      { cosa: 'Pubblicare le prime foto delle camere', perche: 'oggi online non ci sono foto recenti' },
      { cosa: 'Preparare il primo mese di post', perche: 'serve una presenza costante sui social' },
    ],
    da_confermare: ['I giorni di chiusura'],
  });
  const sito = (testo: string) => ({
    sottotitolo: 'Albergo in centro',
    pagine: [{ titolo: 'Home', percorso: '/', sezioni: [{ titolo: 'Chi siamo', testo, stato: 'da_confermare' }] }],
    da_confermare: [{ voce: 'Orari della reception', perche: 'non li abbiamo: li scrive il titolare' }],
    fonti: ['https://www.openstreetmap.org/node/1'],
    note: ['Foto della hall e delle camere alla visita'],
  });

  it('l’analisi di un albergo a 4 stelle entra; con un voto senza «Google» si scarta', () => {
    expect(analisiDallaRisposta(analisi('L’Hotel Roma a 4 stelle è vicino alla stazione e ai musei.'), 'base', 'Hotel Roma').ok).toBe(true);
    expect(analisiDallaRisposta(analisi('Il locale ha una media di 4,5 stelle fra i clienti.'), 'base', 'Hotel Roma').ok).toBe(false);
    expect(analisiDallaRisposta(analisi('Ha raccolto 230 opinioni in un anno.'), 'base', 'Hotel Roma').ok).toBe(false);
  });

  it('la bozza del sito di un albergo a 3 stelle entra; con le stelle in fila si scarta', () => {
    expect(sitoDallaRisposta(sito('L’Hotel Roma a 3 stelle accoglie chi arriva in città per lavoro, con la colazione a 5 stelle.'), 'base', 'Hotel Roma').ok).toBe(true);
    expect(sitoDallaRisposta(sito('Gli ospiti ci danno ★★★★★ da anni, grazie a tutti.'), 'base', 'Hotel Roma').ok).toBe(false);
    expect(sitoDallaRisposta(sito('Un albergo votato a 5 stelle dagli ospiti.'), 'base', 'Hotel Roma').ok).toBe(false);
  });
});
