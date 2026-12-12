import { describe, it, expect, vi } from 'vitest';

/**
 * Il gioco d'azzardo nel piano dell'AD. In Italia la pubblicità del gioco con vincite in denaro è vietata, e un testo
 * che nomina una sala scommesse non deve uscire dall'AD. La bozza del sito fermava Snai, Lottomatica, Eurobet e
 * Goldbet; il piano del mese dello stesso locale no: col locale «Caffè di Prova», «Punto Snai aperto ogni giorno in
 * centro.» passava nel piano e cadeva nel sito. Adesso il piano e la bozza del sito usano la stessa lista delle parole
 * del gioco e del tabacco, e il nome del locale si toglie ancora prima del controllo: un «Bar Tabacchi» può chiamarsi
 * così.
 *
 * Il collaudo ha trovato i buchi accanto. Il piano toglieva gli hashtag prima del controllo: «#snai» in una
 * didascalia e «#Snai» negli hashtag fissi passavano. E la lista larga fermava testi leciti, che nel piano buttano
 * via tutto il mese: «un poker di antipasti», «lasciate svaporare il vino».
 *
 * Il secondo collaudo ha trovato quello che la prima correzione rompeva. Lo slot di tempo torna com'era prima, nella
 * scheda del venditore, nel piano e nella bozza: «slot liberi», «slot per…», «slot di…» passano, «Ogni slot paga il
 * doppio» cade. Il piano guarda il gioco solo nei testi che si pubblicano (temi, didascalie, hashtag), non nelle note
 * di servizio, e il motivo dice la parola trovata. Il nome del locale scritto attaccato si toglie solo dentro un
 * hashtag: col locale «S.N.A.I.», «il punto snai» resta e cade.
 */

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

const { pianoDallaRisposta } = await import('@/lib/agenzia/piano-completo-ad');
const { pianoDelPrimoMese, hashtagDelNome } = await import('@/lib/agenzia/piano-del-primo-mese');
const { sitoDallaRisposta } = await import('@/lib/agenzia/sito-dell-ordine-ad');
const { GIOCO_TABACCO } = await import('@/lib/agenti/scheda');

/** Il motivo dello scarto nomina la parola che ha fermato il piano, perché SDG sappia cosa far correggere. */
const GIOCO_NEL_PIANO = /^il piano dell’AD nomina gioco o tabacco \(«[^»]+»\), che non si pubblicizzano$/;
const giocoNelPiano = (parola: string) => `il piano dell’AD nomina gioco o tabacco («${parola}»), che non si pubblicizzano`;
const GIOCO_NEL_SITO = /nomina gioco o tabacco/;

type Altri = Partial<{ hashtag: string; note: string[]; cosa_riprendere: string; in_citta: string; canali_e_tono: string; prima_di_pubblicare: string; indirizzo: string; hashtagDiPartenza: boolean }>;

function piano(locale: string, didascalia: string, altri: Altri = {}) {
  const partenza = pianoDelPrimoMese({ nome: locale, tipo: 'bar', fascia: 'base', visitaIl: '2026-12-03T09:00:00Z', citta: 'Piacenza', indirizzo: altri.indirizzo ?? null });
  const risposta = {
    intestazione: {
      canali_e_tono: altri.canali_e_tono ?? 'Instagram e Facebook, tono cordiale.',
      hashtag: altri.hashtag ?? (altri.hashtagDiPartenza ? partenza.intestazione.hashtag : '#Piacenza'),
      prima_di_pubblicare: altri.prima_di_pubblicare ?? 'Confermare gli orari col titolare',
    },
    contenuti: partenza.contenuti.map((c, i) => ({
      data: c.data, ora: c.ora, tipo: c.tipo, tema: `Tema ${i}`,
      didascalia: i === 0 ? didascalia : `Buongiorno dal locale ${i} #Piacenza`,
      cosa_riprendere: i === 0 && altri.cosa_riprendere ? altri.cosa_riprendere : 'Il bancone e la vetrina',
      in_citta: i === 0 && altri.in_citta ? altri.in_citta : null,
      fonte_evento: null,
    })),
    note: altri.note ?? [],
  };
  return pianoDallaRisposta(risposta, partenza, 'base');
}

const sito = (locale: string, frase: string) => sitoDallaRisposta({
  sottotitolo: 'Bar e caffetteria in centro',
  pagine: [{ titolo: 'Home', percorso: '/', sezioni: [{ titolo: 'Chi siamo', testo: frase, stato: 'da_confermare' as const }] }],
  da_confermare: [{ voce: 'Orari di apertura', perche: 'non li abbiamo: li scrive il titolare' }],
  fonti: [] as string[],
  note: ['Foto della vetrina alla visita'],
}, 'base', locale);

const motivo = (e: { ok: true } | { ok: false; motivo: string }) => (e.ok ? 'passa' : e.motivo);

/** Le sale scommesse, con la parola che il motivo dello scarto del piano deve nominare. */
const SALE_SCOMMESSE: [string, string][] = [
  ['Punto Snai aperto ogni giorno in centro.', 'snai'],
  ['Ricevitoria Lottomatica aperta ogni giorno in centro.', 'ricevitoria'],
  ['Il corner Lottomatica è aperto ogni giorno in centro.', 'lottomatica'],
  ['Da noi trovi il corner Eurobet per le partite della domenica.', 'eurobet'],
  ['Il punto Goldbet è aperto ogni giorno in centro.', 'goldbet'],
];

/** Parole del gioco e del tabacco che né il piano né la bozza del sito fermavano: ora la lista è la stessa per tutti e due. */
const ALTRE_PAROLE = [
  'Le nuove slot machine sono arrivate in sala.',
  'Da noi trovi IQOS e tutte le ricariche.',
  'Tenta la fortuna con il 10eLotto al bancone.',
  'Il corner Betflag è aperto ogni giorno in centro.',
  'Liquidi per lo svapo sempre disponibili in negozio.',
];

/** Le forme del gioco che restano ferme anche con la lista stretta. */
const ANCORA_GIOCO = [
  'Giovedì sera torneo di poker nel locale.',
  'Torneo di poker di sabato sera nel locale.',
  'Serata poker di beneficenza',
  'Venerdì serata bingo nel locale, vi aspettiamo.',
  'Stasera si gioca a bingo!',
  // «Bingo!» esclamazione cade anche lei: un falso allarme raro, accettato perché «si gioca a bingo!» non passi.
  'Bingo! È arrivato il panettone.',
  // «slot» come prima: cade, salvo quando dopo viene «di», «per», «orari…» o «liberi…»
  'Le slot sono in fondo alla sala.',
  'I nuovi slot sono arrivati in sala giochi.',
  'Slot da 3 rulli in fondo alla sala.',
  'Ogni slot paga il doppio.',
  // poker: l'eccezione dei cibi vale solo per la parola intera
  "Torneo di poker d'assaggio per principianti.",
  'Torneo di poker di primi passi per principianti.',
  'Serata poker di gusto, fiches incluse.',
  'Torneo di poker di sapore texano.',
  'Arrivati i nuovi liquidi per lo svapo.',
  'Ricevitoria Lottomatica aperta ogni giorno in centro.',
  'Ricevitoria aperta tutti i giorni',
  // la ricevitoria cade anche dentro un hashtag composto, come alla base
  'Il caffè è pronto ogni mattina. #RicevitoriaLotto',
];

/** Testi leciti che la lista larga fermava: nel piano una parola sola buttava via tutto il mese. */
const LECITI = [
  'Un poker di antipasti per iniziare la cena.',
  'Un poker d’antipasti per iniziare la cena.',
  "Un poker d'antipasti per iniziare la cena.",
  'Sfumate col vino bianco e lasciate svaporare il vino.',
  'Cuffie e ricevitori bluetooth sempre disponibili in negozio.',
  // lo slot di tempo passa come prima, nella scheda del venditore, nel piano e nella bozza del sito
  'Ci sono ancora slot liberi per la degustazione di vini.',
  'Prenotazioni aperte, slot per il brunch della domenica.',
  'Novità: slot per il ritiro anche la domenica.',
  'Ritiro in negozio in slot di mezz’ora.',
  'Scegli una delle slot disponibili per il ritiro.',
  'Slot di 30 minuti per la degustazione',
  'Slot di consegna pieni per sabato.',
  'Slot di ritiro ancora liberi in negozio.',
  'Prenota lo slot per il ritiro in negozio.',
  'Il nostro poker di formaggi stagionati.',
  'Un poker di gusti per la merenda.',
];

describe('il piano dell’AD ferma il gioco come la bozza del sito', () => {
  it.each(SALE_SCOMMESSE)('col locale «Caffè di Prova», «%s» non passa nel piano, e il motivo dice «%s»', (frase, parola) => {
    expect(motivo(piano('Caffè di Prova', frase))).toBe(giocoNelPiano(parola));
  });

  it.each(SALE_SCOMMESSE)('col locale «Caffè di Prova», «%s» non passa nella bozza del sito', (frase) => {
    expect(motivo(sito('Caffè di Prova', frase))).toMatch(GIOCO_NEL_SITO);
  });

  it.each([...ALTRE_PAROLE, ...ANCORA_GIOCO])('col locale «Caffè di Prova», «%s» non passa nella scheda, nel piano né nella bozza del sito', (frase) => {
    expect(GIOCO_TABACCO.test(frase)).toBe(true);
    expect(motivo(piano('Caffè di Prova', frase))).toMatch(GIOCO_NEL_PIANO);
    expect(motivo(sito('Caffè di Prova', frase))).toMatch(GIOCO_NEL_SITO);
  });

  it.each(LECITI)('col locale «Caffè di Prova», «%s» passa nella scheda, nel piano e nella bozza del sito', (frase) => {
    expect(GIOCO_TABACCO.test(frase)).toBe(false);
    expect(motivo(piano('Caffè di Prova', frase))).toBe('passa');
    expect(motivo(sito('Caffè di Prova', frase))).toBe('passa');
  });

  it('la stessa frase senza la sala scommesse passa, nel piano e nella bozza del sito', () => {
    const frase = 'Il punto colazione è aperto ogni giorno in centro.';
    expect(motivo(piano('Caffè di Prova', frase))).toBe('passa');
    expect(motivo(sito('Caffè di Prova', frase))).toBe('passa');
  });
});

describe('il piano dell’AD guarda il gioco nei testi che si pubblicano, hashtag compresi', () => {
  const buona = 'Vieni a trovarci in centro, il caffè è pronto.';

  it('«#snai» in una didascalia non passa, nel piano come nella bozza del sito', () => {
    expect(motivo(piano('Caffè di Prova', `${buona} #snai`))).toBe(giocoNelPiano('snai'));
    expect(motivo(sito('Caffè di Prova', `${buona} #snai`))).toMatch(GIOCO_NEL_SITO);
  });

  it('«#Snai» negli hashtag fissi non passa nel piano, e il motivo dice «snai»', () => {
    expect(motivo(piano('Caffè di Prova', buona, { hashtag: '#Piacenza #Snai' }))).toBe(giocoNelPiano('snai'));
  });

  it('una «Tabaccheria Rossi» non perde il piano per le parole del tabacco nelle note di servizio', () => {
    const altri = {
      cosa_riprendere: 'Il bancone della tabaccheria senza inquadrare le sigarette',
      note: ['Nessun riferimento a tabacco o gioco nei post.'],
    };
    expect(motivo(piano('Tabaccheria Rossi', buona, altri))).toBe('passa');
  });

  it.each<[string, Altri]>([
    ['in «cosa riprendere»', { cosa_riprendere: 'Il bancone della tabaccheria senza inquadrare le sigarette' }],
    ['nelle note', { note: ['Nessun riferimento a tabacco o gioco nei post.'] }],
    ['in «in città»', { in_citta: 'Mercatino di Natale in piazza, accanto alla tabaccheria' }],
    ['in «canali e tono»', { canali_e_tono: 'Instagram e Facebook, tono cordiale, niente tabacco.' }],
    ['in «prima di pubblicare»', { prima_di_pubblicare: 'Confermare col titolare che le sigarette non si vedano in foto' }],
  ])('il tabacco %s, che non si pubblica, non fa cadere il piano', (_dove, altri) => {
    expect(motivo(piano('Caffè di Prova', buona, altri))).toBe('passa');
  });

  it('gli stessi campi senza il gioco passano', () => {
    expect(motivo(piano('Caffè di Prova', `${buona} #CaffèInCentro`, { hashtag: '#Piacenza #CaffèInCentro', note: ['Foto della vetrina alla visita.'] }))).toBe('passa');
  });
});

describe('il nome del locale si toglie prima del controllo, anche scritto in un hashtag', () => {
  it('un «Bar Tabacchi» può chiamarsi così, nel piano e nella bozza del sito, anche con «#BarTabacchi»', () => {
    for (const frase of ['Al Bar Tabacchi il caffè è pronto ogni mattina in centro.', 'Il caffè è pronto ogni mattina in centro. #BarTabacchi']) {
      expect(motivo(piano('Bar Tabacchi', frase))).toBe('passa');
      expect(motivo(sito('Bar Tabacchi', frase))).toBe('passa');
    }
    expect(motivo(piano('Bar Tabacchi', 'Il caffè è pronto ogni mattina in centro.', { hashtag: '#Piacenza #BarTabacchi' }))).toBe('passa');
  });

  it('una «Tabaccheria Rossi» può usare il suo nome come hashtag, nel piano e nella bozza del sito', () => {
    const frase = 'Il caffè è pronto ogni mattina in centro. #TabaccheriaRossi';
    expect(motivo(piano('Tabaccheria Rossi', frase))).toBe('passa');
    expect(motivo(sito('Tabaccheria Rossi', frase))).toBe('passa');
    expect(motivo(piano('Tabaccheria Rossi', 'Il caffè è pronto ogni mattina in centro.', { hashtag: '#Piacenza #TabaccheriaRossi' }))).toBe('passa');
  });

  it('il nome attaccato non si toglie se dopo c’è il trattino basso: «#TabaccheriaRossi_snai» cade', () => {
    const frase = 'Il caffè è pronto ogni mattina #TabaccheriaRossi_snai';
    expect(motivo(piano('Tabaccheria Rossi', frase))).toMatch(GIOCO_NEL_PIANO);
    expect(motivo(sito('Tabaccheria Rossi', frase))).toMatch(GIOCO_NEL_SITO);
    expect(motivo(piano('Tabaccheria Rossi', 'Il caffè è pronto ogni mattina #TabaccheriaRossi'))).toBe('passa');
    expect(motivo(sito('Tabaccheria Rossi', 'Il caffè è pronto ogni mattina #TabaccheriaRossi'))).toBe('passa');
  });

  it('un nome lungo può usare il suo hashtag fisso, che il piano di partenza taglia a 40 lettere', () => {
    const locale = 'Tabaccheria Ricevitoria Lotto del Corso Vittorio Emanuele';
    const fisso = hashtagDelNome(locale);
    expect(fisso).toHaveLength(41); // «#» e 40 lettere: il nome attaccato intero non combacia
    expect(motivo(piano(locale, `Il caffè è pronto ogni mattina in centro. ${fisso}`, { hashtag: `#Piacenza ${fisso}` }))).toBe('passa');
    // la stessa forma tagliata fuori da un hashtag non si toglie, e il controllo del tabacco la vede
    expect(motivo(piano(locale, `Il caffè è pronto ogni mattina in centro, ${fisso.slice(1)}.`))).toBe(giocoNelPiano(fisso.slice(1).toLowerCase()));
    // e neanche se dopo l'hashtag tagliato c'è il trattino basso
    expect(motivo(piano(locale, `Il caffè è pronto ogni mattina in centro. ${fisso}_snai`))).toMatch(GIOCO_NEL_PIANO);
  });

  it('il piano non cade sui suoi hashtag fissi, anche col nome con la virgola; un hashtag diverso si controlla', () => {
    const locale = 'Tabaccheria, Ricevitoria Rossi';
    const altri = { indirizzo: 'Via Roma 1', hashtagDiPartenza: true };
    expect(hashtagDelNome(locale)).toBe('#TabaccheriaRicevitoriaRossi');
    expect(motivo(piano(locale, 'Il caffè è pronto ogni mattina in centro. #TabaccheriaRicevitoriaRossi', altri))).toBe('passa');
    expect(motivo(piano(locale, 'Il caffè è pronto ogni mattina in centro. #Ricevitoria', altri))).toMatch(GIOCO_NEL_PIANO);
    expect(motivo(piano(locale, 'Il caffè è pronto ogni mattina in centro. #TabaccheriaRicevitoriaRossiPiacenza', altri))).toMatch(GIOCO_NEL_PIANO);
  });

  it('il nome attaccato si toglie anche quando la parola del tabacco viene dopo una lettera accentata', () => {
    // «#caffètabacchisport»: per l'espressione la «è» non è una lettera, quindi «tabacchisport» sembra una parola a sé.
    const locale = 'Caffè Tabacchi Sport';
    const frase = `Il caffè è pronto ogni mattina in centro. ${hashtagDelNome(locale)}`;
    expect(motivo(piano(locale, frase, { hashtag: `#Piacenza ${hashtagDelNome(locale)}` }))).toBe('passa');
    expect(motivo(sito(locale, frase))).toBe('passa');
    expect(motivo(piano('Caffè di Prova', frase))).toMatch(GIOCO_NEL_PIANO);
    expect(motivo(sito('Caffè di Prova', frase))).toMatch(GIOCO_NEL_SITO);
  });

  it('il nome attaccato si toglie solo dentro un hashtag: col locale «S.N.A.I.», «il punto snai» cade', () => {
    const frase = 'Il punto snai è aperto in centro.';
    expect(motivo(piano('S.N.A.I.', frase))).toBe(giocoNelPiano('snai'));
    expect(motivo(sito('S.N.A.I.', frase))).toMatch(GIOCO_NEL_SITO);
  });

  it('il «Bar Tabacchi» non può pubblicizzare le sigarette né il gioco', () => {
    expect(motivo(piano('Bar Tabacchi', 'Al Bar Tabacchi trovi le sigarette elettroniche nuove.'))).toMatch(GIOCO_NEL_PIANO);
    expect(motivo(piano('Bar Tabacchi', 'Al Bar Tabacchi apre il corner Snai per le partite.'))).toMatch(GIOCO_NEL_PIANO);
    expect(motivo(piano('Bar Tabacchi', 'Il caffè è pronto ogni mattina. #BarTabacchi #tabaccheria'))).toMatch(GIOCO_NEL_PIANO);
    expect(motivo(sito('Bar Tabacchi', 'Al Bar Tabacchi apre il corner Snai per le partite.'))).toMatch(GIOCO_NEL_SITO);
    expect(motivo(sito('Bar Tabacchi', 'Al Bar Tabacchi trovi le sigarette elettroniche nuove.'))).toMatch(GIOCO_NEL_SITO);
  });
});
