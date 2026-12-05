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
 *
 * Una frase scartata fa cadere TUTTO l'output (bozza del sito, piano, analisi): un falso positivo è peggio di un voto che
 * passa. Quindi nessuna regressione: ogni frase che passava prima della riparazione passa ancora, a meno che contenga
 * un segnale di voto esplicito. «N stelle» senza segnale è una categoria, un nome o una decorazione e resta.
 */

// Come la chiamano l'analisi, il piano e il sito: nessun limite di lunghezza, conta solo cosa dice la frase.
const mostrabile = (t: string) => fraseMostrabile(t, 1, 10_000);

// Si scartano. Prima della riparazione passavano tutte (salvo «4,6 su 5 su Google» e «4,8 ⭐»): ognuna ha un segnale di voto esplicito.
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
  `Il giudizio dei clienti è ${'⭐️'.repeat(4)} da mesi.`,
  'I clienti lo votano 4/5 in media da un anno.',
  'I clienti danno 5⭐ alla colazione.',
  // Il voto da solo.
  '5 stelle!',
  'Cinque stelle.',
  // Le parole di voto e i simboli.
  '🌟🌟🌟🌟🌟 per la colazione, dicono gli ospiti.',
  '★★★★☆',
  '4,8 ⭐',
  'Cucina ⭐ 5/5',
  'Servizio: 5/5',
  'I clienti ci danno 5 Stelle da anni.',
  'Un ristorante recensito a 5 stelle.',
  'Premiati a 5 stelle dai nostri ospiti.',
  'Un rating da 5 stelle tra chi ci ha provato.',
  'Feedback a 5 stelle da tutti i clienti.',
  'votato dai clienti a 5 stelle',
  'Commenti a 5 stelle sulla pizza.',
  'Il ristorante è considerato un 5 stelle dai clienti',
  // I conti.
  'Più di 200+ recensioni positive',
  'Oltre 1k recensioni positive.',
  'Recensioni totali: 230',
  'Le recensioni sono 230, quasi tutte positive.',
  'Ha raccolto 230 opinioni in un anno.',
];

// Restano. Ognuna passava anche prima della riparazione (d6311ff^): è la prova che non ci sono regressioni.
const LECITE_DELLA_BASE = [
  // Categorie d'albergo, nomi, Michelin, decorazioni.
  '1 stella Michelin',
  '2 stelle Michelin',
  'Colazione a 5 stelle',
  'Il concorrente più vicino è il Bar Le 3 Stelle, in piazza.',
  'Pizzeria Le 5 Stelle',
  'Il Movimento 5 Stelle in consiglio comunale',
  'L’Hotel Roma a 4 stelle',
  'L’Hotel Roma è un 4 stelle',
  'albergo diffuso a 3 stelle',
  'albergo a quattro stelle',
  'Il locale a 3 stelle accoglie chi arriva in città per lavoro.',
  'Hotel 4 stelle aperti a Natale',
  'hotel 4 stelle piacenza',
  'hotel 4 stelle superior',
  'Gli alberghi a 4 e 5 stelle della zona puntano sui turisti.',
  'Categoria: 4 stelle superior, nel centro storico.',
  'Struttura 4 stelle con parcheggio privato.',
  'Pensione 2 stelle a conduzione familiare.',
  'Hotel Bellavista, 3 stelle in centro.',
  'Il nostro 3 stelle è a due passi dal Duomo.',
  'Albergo diffuso tre stelle nel borgo antico.',
  'Il B&B, un 3 stelle tranquillo.',
  '5 stelle lusso nel cuore della città',
  '4 stelle nel cuore della città',
  'Natale in hotel: 4 stelle, spa e cena di gala',
  'Hotel 4 stelle: strategia sui social media del locale.',
  'Un albergo 4 stelle di media grandezza.',
  '3 post al mese con le stelle di Natale in vetrina',
  'Tre stelle di Natale in vetrina per le feste.',
  // «Merita un 5 stelle» resta: senza un segnale di voto è detto come «L’Hotel Roma è un 4 stelle».
  'Merita un 5 stelle',
  // Simboli: una fila da 1 a 4 senza segnale, o un simbolo staccato da un numero.
  'Una serata speciale in centro 🌟 per tutta la famiglia.',
  'Il pranzo della domenica ⭐⭐⭐',
  'Sabato 5 ⭐ serata speciale',
  'Hotel Roma ★★★★ in centro',
  '⭐⭐ Nuovo menù ⭐⭐',
  '⭐ Novità di dicembre ⭐',
  // Conti che sono obiettivi o temi.
  'Fare 2 valutazioni dei risultati a metà mese.',
  'Raccogliere 10 opinioni dei clienti con un breve sondaggio.',
  'Le mille opinioni sul nuovo parcheggio in piazza.',
  'Raccogliere trenta recensioni entro marzo',
  'Rispondere a tre recensioni a settimana',
  'Settimana 4 valutazione dei risultati',
  // Date, frazioni, orari, numeri qualunque.
  'Aperitivo con gli ospiti 3/5, ore 19',
  'Serata di gala per i clienti 4/5',
  '1/10 Festa del patrono: aspettiamo clienti nuovi.',
  '1/10 Festa del patrono: occasione per farsi vedere dai clienti nuovi.',
  'Mercato contadino 3/5 e 17/5: tanti clienti.',
  'Pubblicare 4/5 post a settimana con le foto dei clienti.',
  'Pubblicare 4/5 post a settimana nel periodo delle feste.',
  'Rispondere alle recensioni 4/5 volte a settimana',
  'Inaugurazione: 5/5 alle 18',
  'Il voto del 25/5 per le comunali',
  'Festa dei lavoratori 1/5 in Piazza Cavalli',
  'Contributi per il commercio, domande entro il 31/5',
  'il 25/12 e il 26/12',
  'Orari 9/13 e 15/19',
  'dal 1/10 al 15/10',
  '9 su 10 cercano online',
  'Settimana 1: 3 post a settimana',
  'Aperto dal 1985, a 5 minuti dal centro.',
  'Aperto dal 1985, risponde a tutte le recensioni',
  'Rispondere a una recensione negativa con calma',
  'Menù da 4 portate',
];

describe('il controllo comune delle frasi ferma anche i voti detti senza «Google»', () => {
  it.each(VOTI)('si scarta: %s', (t) => {
    expect(mostrabile(t)).toBeNull();
  });
});

describe('nessuna regressione: le frasi che passavano prima della riparazione passano ancora', () => {
  it('l’elenco è abbastanza lungo da valere come prova', () => {
    expect(LECITE_DELLA_BASE.length).toBeGreaterThanOrEqual(40);
  });

  it.each(LECITE_DELLA_BASE)('resta: %s', (t) => {
    expect(mostrabile(t)).toBe(t);
  });

  it('10.000 caratteri di «duecento» ripetuto: il controllo dei voti costa meno di 50 ms (niente ripetizioni annidate)', () => {
    const tempo = (frase: string) => {
      mostrabile(frase);
      const inizio = performance.now();
      mostrabile(frase);
      return performance.now() - inizio;
    };
    // Il resto del controllo comune costa lo stesso su ogni parola lunga: si confronta con una parola che non è un numero.
    const riferimento = tempo('abcdefgh'.repeat(1250));
    for (const lunga of ['duecento'.repeat(1250), `${'duecento'.repeat(1248)} recensioni`]) {
      expect(tempo(lunga) - riferimento).toBeLessThan(50);
    }
    // Con la regola di prima 194 caratteri costavano 386 ms, e il tempo si quadruplicava ogni due «duecento».
    expect(tempo(`${'duecento'.repeat(40)} x`)).toBeLessThan(50);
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

  it('l’analisi con una data 3/5 e i «clienti» entra', () => {
    expect(analisiDallaRisposta(analisi('Mercato contadino 3/5 e 17/5: tanti clienti.'), 'base', 'Hotel Roma').ok).toBe(true);
    expect(analisiDallaRisposta(analisi('Aperitivo con gli ospiti 3/5, ore 19'), 'base', 'Hotel Roma').ok).toBe(true);
  });

  it('la bozza del sito di un albergo entra; con le stelle in fila o un voto si scarta', () => {
    expect(sitoDallaRisposta(sito('L’Hotel Roma a 3 stelle accoglie chi arriva in città per lavoro, con la colazione a 5 stelle.'), 'base', 'Hotel Roma').ok).toBe(true);
    expect(sitoDallaRisposta(sito('Un 4 stelle nel cuore di Piacenza, a due passi dal Duomo.'), 'base', 'Hotel Roma').ok).toBe(true);
    expect(sitoDallaRisposta(sito('Hotel Roma, 4 stelle in centro.'), 'base', 'Hotel Roma').ok).toBe(true);
    expect(sitoDallaRisposta(sito('Gli ospiti ci danno ★★★★★ da anni, grazie a tutti.'), 'base', 'Hotel Roma').ok).toBe(false);
    expect(sitoDallaRisposta(sito('Un albergo votato a 5 stelle dagli ospiti.'), 'base', 'Hotel Roma').ok).toBe(false);
  });
});
