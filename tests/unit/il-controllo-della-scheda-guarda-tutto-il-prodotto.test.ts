import { describe, it, expect } from 'vitest';
import {
  controllaLaScheda,
  fraseDelProblema,
  normalizza,
  testiDelProdotto,
  type TestoDaControllare,
} from '@/lib/products/controllo-della-scheda';

/**
 * 9/12/2026 sera — IL CONTROLLO DELLA SCHEDA (lib/products/controllo-della-scheda.ts). Nicola: «il controllo deve
 * essere su tutto del singolo prodotto». Il filtro AI del sito è spento (costa una chiave a pagamento): questo è il
 * controllo fisso, gratis, che sta fra il testo dell'AD e i clienti. Casi (dato → atteso):
 *
 *  · «Il più buono di Piacenza» scritto dall'AD → promessa, colpa dell'AD; scritto dal negozio → niente;
 *  · «senza glutine» dall'AD, e il negozio non l'ha mai scritto → promessa; il negozio l'ha scritto → niente;
 *  · «con nocciole» dall'AD in un alimento → allergeni; in un oggetto di casa → niente; il negozio ha scritto
 *    «nocciole» → niente;
 *  · un telefono, un'email, un sito, un profilo, un IBAN (anche a gruppi di quattro) → contatti, in qualunque campo;
 *  · «pistola» nel nome scritto dal negozio → vietato, colpa del negozio (l'AD non va rimandato a riscrivere);
 *  · parole che contengono le voci ma non lo sono («biondo», «doccia», «fatto con cura», «la confezione contiene»)
 *    → niente;
 *  · prezzo 0,05 € o 15.000 €, 20.000 pezzi → numeri, con la colpa di chi li ha scritti.
 */

const ad = (testo: string, campo = 'descrizione'): TestoDaControllare => ({ campo, testo, dellAd: true });
const negozio = (testo: string, campo = 'nome'): TestoDaControllare => ({ campo, testo, dellAd: false });

const controlla = (testi: TestoDaControllare[], extra: Partial<Parameters<typeof controllaLaScheda>[0]> = {}) =>
  controllaLaScheda({ testi, scrittoDalNegozio: [], alimento: false, ...extra });

describe('le promesse che solo il negozio può fare', () => {
  it('«il più buono» scritto dall\'AD si ferma, con la colpa dell\'AD', () => {
    const [p, ...altri] = controlla([ad('Il più buono di Piacenza, appena sfornato.')]);
    expect(altri).toEqual([]);
    expect(p).toMatchObject({ campo: 'descrizione', regola: 'promessa', colpa: 'ad' });
    expect(fraseDelProblema(p)).toContain('il piu buono');
  });

  it('la stessa promessa scritta dal negozio è sua: non si ferma', () => {
    expect(controlla([negozio('Il più buono di Piacenza')])).toEqual([]);
    expect(controlla([ad('Torta senza glutine, morbida.')], { scrittoDalNegozio: ['Torta senza glutine'] })).toEqual([]);
  });

  it('le diciture con regole e certificati si fermano tutte', () => {
    for (const frase of ['Pane bio', 'Formaggio DOP', 'Miele a km 0', 'Senza conservanti', 'Prodotto vegano', '100% naturale']) {
      const trovati = controlla([ad(frase)]);
      expect(trovati.map((x) => x.regola), frase).toContain('promessa');
    }
    // «light» promette qualcosa solo su un alimento: una «ring light» è una lampada (collaudo del 9/12 sera).
    expect(controlla([ad('Biscotti light')], { alimento: true }).map((x) => x.regola)).toContain('promessa');
    expect(controlla([ad('Ring light per le dirette')])).toEqual([]);
  });

  it('parole che contengono una voce ma non la sono passano', () => {
    for (const frase of ['Bambola dai capelli biondi', 'Tenda da doccia a righe', 'Fatto con cura, a mano', 'La confezione contiene sei pezzi', 'Docce e lavandini']) {
      expect(controlla([ad(frase)]), frase).toEqual([]);
    }
  });

  it('una voce alla fine di un\'altra parola passa: il confine conta anche a sinistra', () => {
    // «uovo» dentro «nuovo», «eroina» dentro «supereroina».
    expect(controlla([ad('Nuovo gusto, appena sfornato')], { alimento: true }), 'nuovo').toEqual([]);
    expect(controlla([ad('Bambola supereroina con mantello')]), 'supereroina').toEqual([]);
    expect(controlla([ad('Torta con uovo fresco')], { alimento: true }).map((x) => x.trovato)).toEqual(['uovo']);
  });

  it('accenti e maiuscole non aiutano a passare', () => {
    expect(normalizza('  IL PIÙ   Buono ')).toBe('il piu buono');
    expect(controlla([ad('IL PIÙ BUONO')]).map((x) => x.regola)).toEqual(['promessa']);
  });
});

describe('allergeni e ingredienti li scrive il negozio', () => {
  it('in un alimento, «con nocciole» scritto dall\'AD si ferma', () => {
    const trovati = controlla([ad('Torta morbida con nocciole tostate.')], { alimento: true });
    expect(trovati).toEqual([expect.objectContaining({ regola: 'allergeni', colpa: 'ad', trovato: 'nocciole' })]);
  });

  it('in un oggetto di casa la stessa parola passa', () => {
    expect(controlla([ad('Tagliere in legno color nocciola.')], { alimento: false })).toEqual([]);
  });

  it('se il negozio ha scritto «nocciole», l\'AD può ripeterlo', () => {
    expect(controlla([ad('Torta morbida con nocciole tostate.')], { alimento: true, scrittoDalNegozio: ['Torta nocciole'] })).toEqual([]);
  });

  it('un campo del negozio con un allergene non è un problema: è la sua dichiarazione', () => {
    expect(controlla([negozio('glutine, uova', 'Allergeni')], { alimento: true })).toEqual([]);
  });
});

describe('i contatti fuori da MyCity non vanno nella scheda', () => {
  const casi: Array<[string, string]> = [
    ['Chiamaci al 333 1234567', '333 1234567'],
    ['Telefono 0523 123456', '0523 123456'],
    ['Scrivi a bottega@esempio.it', 'bottega@esempio.it'],
    ['Ordina su www.bottega.it', 'www.bottega.it'],
    ['Visita bottega.it per altro', 'bottega.it'],
    ['Seguici su @labottega_pc', '@labottega_pc'],
  ];
  for (const [frase, atteso] of casi) {
    it(`«${frase}» si ferma`, () => {
      const trovati = controlla([ad(frase)]);
      expect(trovati).toEqual([expect.objectContaining({ regola: 'contatti', trovato: atteso, colpa: 'ad' })]);
    });
  }

  it('anche nel campo del negozio, e anche un IBAN scritto a gruppi di quattro', () => {
    const trovati = controlla([negozio('Paga con IT60 X054 2811 1010 0000 0123 456', 'descrizione')]);
    expect(trovati).toEqual([expect.objectContaining({ regola: 'contatti', colpa: 'negozio' })]);
  });

  it('pesi, misure e codici a barre non sono telefoni', () => {
    for (const frase of ['Confezione da 3 x 250 g', 'Codice 8001234567890', 'Misura 30 x 40 cm', 'Prezzo 12,50 al chilo']) {
      expect(controlla([ad(frase)]), frase).toEqual([]);
    }
  });
});

describe('i prodotti che non si vendono su MyCity', () => {
  it('scritto dall\'AD: colpa dell\'AD', () => {
    expect(controlla([ad('Sigarette artigianali')])).toEqual([expect.objectContaining({ regola: 'vietato', colpa: 'ad' })]);
  });

  it('scritto dal negozio, anche se l\'AD lo ripete nel nome: colpa del negozio', () => {
    const trovati = controlla([ad('Pistola Beretta 92, usata in poligono', 'nome')], { scrittoDalNegozio: ['Pistola Beretta'] });
    expect(trovati).toEqual([expect.objectContaining({ regola: 'vietato', colpa: 'negozio', trovato: 'pistola' })]);
  });

  it('un vietato nel campo del negozio resta un problema (il prodotto non va in vendita da solo)', () => {
    expect(controlla([negozio('Replica orologio')])).toEqual([expect.objectContaining({ regola: 'vietato', colpa: 'negozio' })]);
  });
});

describe('i numeri che sembrano un errore di battitura', () => {
  it('prezzo sotto 10 centesimi o sopra 10.000 €, più di 10.000 pezzi', () => {
    expect(controlla([], { prezzo: { valore: 0.05, dellAd: false } })).toEqual([expect.objectContaining({ campo: 'prezzo', regola: 'numeri', colpa: 'negozio' })]);
    expect(controlla([], { prezzo: { valore: 15_000, dellAd: true } })).toEqual([expect.objectContaining({ campo: 'prezzo', colpa: 'ad' })]);
    expect(controlla([], { pezzi: { valore: 20_000, dellAd: false } })).toEqual([expect.objectContaining({ campo: 'pezzi' })]);
  });

  it('prezzi e pezzi normali passano, e un prezzo che non c\'è non è un problema del controllo', () => {
    expect(controlla([], { prezzo: { valore: 3.5, dellAd: false }, pezzi: { valore: 12, dellAd: false } })).toEqual([]);
    expect(controlla([], { prezzo: { valore: null, dellAd: false }, pezzi: { valore: null, dellAd: false } })).toEqual([]);
  });
});

describe('i testi del prodotto, campo per campo', () => {
  it('le caratteristiche sono dell\'AD solo se l\'AD le ha cambiate', () => {
    const testi = testiDelProdotto({
      prodotto: { name: 'Torta', description: 'Morbida e alta.', tags: ['torta', 'dolce'], attributes: { peso: '500 g', allergeni: 'glutine' } },
      campiDellAd: new Set(['description', 'attributes']),
      attributiPrima: { allergeni: 'glutine' },
      etichetta: (k) => k.toUpperCase(),
    });
    expect(testi).toEqual([
      { campo: 'nome', testo: 'Torta', dellAd: false },
      { campo: 'descrizione', testo: 'Morbida e alta.', dellAd: true },
      { campo: 'parole chiave', testo: 'torta, dolce', dellAd: false },
      { campo: 'PESO', testo: '500 g', dellAd: true },
      { campo: 'ALLERGENI', testo: 'glutine', dellAd: false },
    ]);
  });
});
