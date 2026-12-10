import { describe, it, expect } from 'vitest';
import {
  controllaLaScheda,
  controllaNelNegozio,
  fraseDelProblema,
  sembraUnAlimento,
  type TestoDaControllare,
} from '@/lib/products/controllo-della-scheda';
import { avvisoFotoDoppie, improntaDellaFoto, separaLeFotoDoppie } from '@/lib/products/foto-doppie';
import { FotoDelNegozio, REGOLE_PER_L_AD } from '@/lib/products/schede-dalle-foto';

/**
 * I CINQUE CONTROLLI DELLA SCHEDA — 10/12/2026, Nicola: «fai le prime 5».
 *  ① un alimento nella categoria sbagliata · ② un allergene evidente che manca · ③ le foto doppie
 *  ④ un prezzo fuori scala nel negozio · ⑤ un doppione nel negozio
 * E i falsi allarmi e i buchi trovati dai due collaudi del 9/12 sera sul controllo della scheda.
 */

const ad = (testo: string, campo = 'descrizione'): TestoDaControllare => ({ campo, testo, dellAd: true });
const parole = (testo: string, alimento = false, negozio: string[] = []) =>
  controllaLaScheda({ testi: [ad(testo)], scrittoDalNegozio: negozio, alimento }).map((p) => `${p.regola}:${p.trovato}`);

describe('① un alimento nella categoria sbagliata', () => {
  it('il nome dice cibo o vino: «Gutturnio», «Biscotti al burro», «Crema di nocciole», «Pane di segale»', () => {
    expect(sembraUnAlimento('Gutturnio Colli Piacentini')).toBe('gutturnio');
    expect(sembraUnAlimento('Biscotti al burro')).toBe('biscotti');
    expect(sembraUnAlimento('Crema di nocciole')).toBe('nocciole');
    // Vince la prima parola del nome.
    expect(sembraUnAlimento('Pane di segale')).toBe('pane');
  });

  it('un oggetto che parla di cibo non è cibo', () => {
    for (const nome of [
      'Tagliere per il pane', 'Coltello da pane', 'Candela al profumo di vaniglia e cioccolato', 'Crema mani al burro di karité',
      'Pasta modellabile per bambini', 'Torta di pannolini', 'Tavolo in noce', 'Maglietta Pizza lover', 'Sapone al latte di capra',
      'Corso di pasta fresca', 'Un pizzico di magia', 'Felpa color miele', 'Peluche orsetto',
    ]) {
      expect(sembraUnAlimento(nome), nome).toBeNull();
    }
  });

  it('i falsi allarmi del collaudo del 10/12: colori in fondo al nome, cosmetici, attrezzi da cucina', () => {
    for (const nome of [
      'Maglione panna', 'Cappotto doppiopetto panna', 'Sciarpa nocciola', 'Pantalone avena', 'Felpa senape', 'Borsa cioccolato',
      'Latte detergente viso', 'Burro di karité puro', 'Olio di mandorle dolci', 'Gelatiera', 'Yogurtiera', 'Spaghettiera',
      'Bistecchiera in ghisa', 'Scatola per biscotti', 'Barattolo da marmellata', 'Tavolo in noce',
    ]) {
      expect(sembraUnAlimento(nome), nome).toBeNull();
    }
  });

  it('una confezione con dentro cibo è cibo; le parole in cima che non contano si saltano', () => {
    expect(sembraUnAlimento('Box degustazione formaggi')).toBe('formaggi');
    expect(sembraUnAlimento('Cesto natalizio con panettone')).toBe('panettone');
    expect(sembraUnAlimento('Bomboniera con confetti alla mandorla')).toBe('confetti');
    expect(sembraUnAlimento('Vasetto di miele millefiori')).toBe('miele');
    expect(sembraUnAlimento('Il nuovo pane di segale')).toBe('pane');
    expect(sembraUnAlimento("L'olio extravergine del frantoio")).toBe('olio extravergine');
  });

  it('fuori da una categoria di cibo è sempre una domanda per il negozio, mai un blocco', () => {
    const prodotto = { id: 'p', name: 'Gutturnio frizzante', category_id: 'cat-casa' };
    expect(controllaNelNegozio({ prodotto, alimento: false })).toEqual([
      expect.objectContaining({ regola: 'categoria', trovato: 'gutturnio', colpa: 'negozio' }),
    ]);
  });

  it('dentro una categoria di cibo, senza categoria, o per un servizio non si guarda', () => {
    expect(controllaNelNegozio({ prodotto: { id: 'p', name: 'Gutturnio', category_id: 'cat-vini' }, alimento: true })).toEqual([]);
    expect(controllaNelNegozio({ prodotto: { id: 'p', name: 'Gutturnio', category_id: null }, alimento: false })).toEqual([]);
    const servizio = { id: 'p', name: 'Gutturnio in cantina, due ore con il vignaiolo', category_id: 'c' };
    expect(controllaNelNegozio({ prodotto: { ...servizio, tipo: 'servizio' }, alimento: false })).toEqual([]);
    expect(controllaNelNegozio({ prodotto: { ...servizio, tipo: 'prodotto' }, alimento: false })).toHaveLength(1);
  });
});

describe('② un allergene evidente che manca fra quelli scritti dal negozio', () => {
  const kefir = (allergeni: string, extra: Record<string, unknown> = {}, name = 'Kefir di capra', description = '') =>
    controllaNelNegozio({ prodotto: { id: 'p', name, description, category_id: 'c', attributes: { allergeni, ...extra } }, alimento: true });

  it('«nessuno dei 14 allergeni» con una traccia scritta: la traccia conta come dichiarata', () => {
    expect(kefir('Nessuno dei 14 allergeni, può contenere tracce di latte')).toEqual([]);
  });

  it('il kefir con «nessuno dei 14 allergeni»: manca il latte (il caso vero del 10/12)', () => {
    const [p, ...altri] = kefir('Nessuno dei 14 allergeni');
    expect(altri).toEqual([]);
    expect(p).toMatchObject({ regola: 'allergene', trovato: 'kefir', colpa: 'negozio' });
    expect(fraseDelProblema(p)).toBe("allergeni: «kefir» — di solito contiene latte, e fra gli allergeni scritti non c'è: va controllato");
  });

  it('dichiarato con le parole di tutti i giorni: passa', () => {
    expect(kefir('latte di capra')).toEqual([]);
    expect(kefir('Contiene derivati del latte')).toEqual([]);
  });

  it('anche gli ingredienti e la descrizione contano', () => {
    expect(kefir('glutine', { ingredienti: 'farina di grano, uova, burro' }, 'Pasta frolla').map((p) => p.trovato)).toEqual(['burro', 'uova']);
    expect(kefir('glutine', {}, 'Biscotti', 'Con nocciole del Piemonte').map((p) => p.trovato)).toEqual(['nocciole']);
  });

  it('«senza uova», «senza latte e uova», «senza glutine» e la spunta «senza glutine» spengono la famiglia', () => {
    expect(kefir('glutine', {}, 'Pasta fresca senza uova')).toEqual([]);
    expect(kefir('glutine', {}, 'Torta senza latte e uova')).toEqual([]);
    expect(kefir('Nessuno dei 14 allergeni', {}, 'Pane senza glutine')).toEqual([]);
    expect(kefir('Nessuno dei 14 allergeni', { senza_glutine: true }, 'Pane casereccio')).toEqual([]);
  });

  it('«senza lattosio» non vuol dire senza latte', () => {
    expect(kefir('Nessuno dei 14 allergeni', {}, 'Mozzarella senza lattosio').map((p) => p.trovato)).toEqual(['mozzarella']);
  });

  it('i modi di dire che non portano l\'allergene: kefir d\'acqua, burro di cacao, noce moscata, latte di mandorla', () => {
    expect(kefir('Nessuno dei 14 allergeni', {}, "Kefir d'acqua al limone")).toEqual([]);
    expect(kefir('frutta a guscio', {}, 'Crema al burro di cacao e latte di mandorla')).toEqual([]);
    expect(kefir('latte', {}, 'Besciamella con noce moscata')).toEqual([]);
  });

  it('i consigli d\'uso non dicono di cosa è fatto: «ideale per panini», «perfetto con la piadina» (collaudo del 10/12)', () => {
    const provolone = (description: string) =>
      controllaNelNegozio({
        prodotto: { id: 'p', name: 'Provolone dolce', description, category_id: 'cat-formaggi', attributes: { allergeni: 'latte' } },
        alimento: true,
      }).map((p) => p.trovato);
    expect(provolone('Stagionato tre mesi, ideale per panini e taglieri.')).toEqual([]);
    expect(provolone('Perfetto con la piadina calda. Da gustare con un bicchiere di vino.')).toEqual([]);
    // Un ingrediente vero, invece, conta ancora.
    expect(provolone('Provolone con pezzi di noci.')).toEqual(['noci']);
  });

  it('il taglio del consiglio arriva al punto, ma si ferma dove comincia la ricetta: «fatti», «ripieno», «contiene», «ingredienti»', () => {
    const allergeni = (name: string, description: string, dichiarati: string) =>
      controllaNelNegozio({
        prodotto: { id: 'p', name, description, category_id: 'cat-dolci', attributes: { allergeni: dichiarati } },
        alimento: true,
      }).map((p) => p.trovato);
    // Una prova per ogni parola che ferma il taglio.
    expect(allergeni('Biscotti friabili', 'Biscotti friabili, ideali per la colazione fatti con farina e nocciole.', 'glutine, latte')).toEqual(['nocciole']);
    expect(allergeni('Cornetto', 'Ottimo a colazione ripieno di crema alle nocciole.', 'glutine, latte, uova')).toEqual(['nocciole']);
    expect(allergeni('Granola', 'Perfetta con lo yogurt e contiene nocciole tostate.', 'glutine')).toEqual(['nocciole']);
    expect(allergeni('Biscotti', 'Ideali per la merenda con ingredienti genuini come farina e nocciole.', 'glutine')).toEqual(['nocciole']);
    // Anche i consigli del secondo gruppo («da gustare», «si abbina») si fermano davanti alla ricetta.
    expect(allergeni('Biscotti', 'Da gustare a colazione fatti con farina e nocciole.', 'glutine')).toEqual(['nocciole']);
  });

  it('gli abbinamenti scritti con le virgole o con «con» restano un consiglio (collaudo del 10/12)', () => {
    const allergeni = (name: string, description: string, dichiarati: string) =>
      controllaNelNegozio({
        prodotto: { id: 'p', name, description, category_id: 'cat-dolci', attributes: { allergeni: dichiarati } },
        alimento: true,
      }).map((p) => p.trovato);
    expect(allergeni('Malvasia secca', 'Vino bianco aromatico, ideale con piatti a base di pesce.', 'solfiti')).toEqual([]);
    expect(allergeni('Ortrugo', 'Ottimo con antipasti, piatti a base di pesce e crostacei.', 'solfiti')).toEqual([]);
    expect(allergeni('Coppa piacentina', 'Perfetta per un tagliere con pane e vino.', 'nessuno')).toEqual([]);
    expect(allergeni('Pecorino stagionato', 'Ottimo con miele, pere e noci.', 'latte')).toEqual([]);
    expect(allergeni('Confettura di fichi', 'Ottima con formaggi e salumi, anche col pane.', 'nessuno')).toEqual([]);
    expect(allergeni('Miele di acacia', 'Miele chiaro da abbinare con i formaggi stagionati.', 'nessuno')).toEqual([]);
    expect(allergeni('Miele di castagno', 'Si abbina a formaggi, pane e noci.', 'nessuno')).toEqual([]);
  });

  it('i vini col nome del vitigno o della zona portano i solfiti; la grappa no; il vitello tonnato porta il pesce', () => {
    const famiglie = (name: string, allergeni = 'latte') =>
      controllaNelNegozio({ prodotto: { id: 'p', name, category_id: 'c', attributes: { allergeni } }, alimento: true }).map((p) => p.trovato);
    expect(famiglie('Barolo DOCG 2019')).toEqual(['barolo']);
    expect(famiglie('Franciacorta brut')).toEqual(['franciacorta']);
    expect(famiglie('Grappa di Gutturnio')).toEqual([]);
    expect(famiglie('Vitello tonnato', 'uova')).toEqual(['tonnato']);
  });

  it('il vino porta i solfiti', () => {
    expect(kefir('Nessuno dei 14 allergeni', {}, 'Gutturnio frizzante').map((p) => p.dettaglio)).toEqual([
      "di solito contiene solfiti, e fra gli allergeni scritti non c'è: va controllato",
    ]);
  });

  it('allergeni vuoti o un prodotto che non è cibo: non si guarda (lo dice già il «pronto per la vendita»)', () => {
    expect(kefir('')).toEqual([]);
    expect(controllaNelNegozio({ prodotto: { id: 'p', name: 'Kefir', category_id: 'c', attributes: { allergeni: 'Nessuno dei 14 allergeni' } }, alimento: false }).filter((p) => p.regola === 'allergene')).toEqual([]);
  });
});

describe('③ le foto doppie', () => {
  const foto = (contenuto: string, nome: string) => new File([contenuto], nome, { type: 'image/jpeg' });

  it('la stessa foto con due nomi diversi ha la stessa impronta', async () => {
    const a = await improntaDellaFoto(foto('pixel', 'a.jpg'));
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(await improntaDellaFoto(foto('pixel', 'IMG_0001.jpg'))).toBe(a);
    expect(await improntaDellaFoto(foto('altri pixel', 'a.jpg'))).not.toBe(a);
  });

  it('la seconda copia nello stesso caricamento, o una foto già sulla scheda, non sale', async () => {
    const gia = await improntaDellaFoto(foto('vecchia', 'vecchia.jpg'));
    const { nuove, doppie } = await separaLeFotoDoppie(
      [foto('uno', 'uno.jpg'), foto('uno', 'uno-copia.jpg'), foto('vecchia', 'di-nuovo.jpg'), foto('due', 'due.jpg')],
      new Set([gia!]),
    );
    expect(nuove.map((n) => n.file.name)).toEqual(['uno.jpg', 'due.jpg']);
    expect(doppie).toEqual(['uno-copia.jpg', 'di-nuovo.jpg']);
    expect(avvisoFotoDoppie(doppie)).toBe("2 foto c'erano già: non le abbiamo caricate due volte.");
    expect(avvisoFotoDoppie(['uno-copia.jpg'])).toBe("«uno-copia.jpg» c'è già fra le foto: non l'abbiamo caricata due volte.");
    expect(avvisoFotoDoppie([])).toBeNull();
  });

  it('se l\'impronta non si sa calcolare la foto entra lo stesso', async () => {
    const rotta = { name: 'x.jpg', size: 1, type: 'image/jpeg', arrayBuffer: () => Promise.reject(new Error('no')) } as unknown as File;
    expect(await improntaDellaFoto(rotta)).toBeNull();
    const { nuove, doppie } = await separaLeFotoDoppie([rotta, rotta], new Set());
    expect(nuove).toHaveLength(2);
    expect(doppie).toEqual([]);
  });
});

describe('④ un prezzo fuori scala nel negozio', () => {
  const altri = [20, 22, 25].map((price, i) => ({ id: `a${i}`, name: `Tagliere ${i}`, category_id: 'cat-casa', price, unit: 'pezzo' }));
  const prezzo = (price: number, extra: Record<string, unknown> = {}, lista = altri) =>
    controllaNelNegozio({ prodotto: { id: 'p', name: 'Tagliere grande', category_id: 'cat-casa', price, unit: 'pezzo', ...extra }, alimento: false, altri: lista })
      .filter((p) => p.regola === 'prezzo');

  it('dieci volte sopra o sotto la mediana dei simili è una domanda; dentro la scala no', () => {
    expect(prezzo(220)[0]).toMatchObject({ trovato: '220,00 €', colpa: 'negozio' });
    expect(prezzo(220)[0].dettaglio).toContain('costano intorno a 22,00 €');
    expect(prezzo(2.2)).toHaveLength(1);
    expect(prezzo(219)).toEqual([]);
    expect(prezzo(2.3)).toEqual([]);
  });

  it('simili vuol dire con la stessa parola di testa: il mestolo non si confronta con le pentole', () => {
    const casalinghi = [
      { id: 'a', name: 'Pentola in acciaio 24 cm', category_id: 'cat-casa', price: 45, unit: 'pezzo' },
      { id: 'b', name: 'Pentola a pressione', category_id: 'cat-casa', price: 60, unit: 'pezzo' },
      { id: 'c', name: 'Pentole antiaderenti, set da 3', category_id: 'cat-casa', price: 80, unit: 'pezzo' },
    ];
    const mestolo = { id: 'p', name: 'Mestolo in legno', category_id: 'cat-casa', price: 4.5, unit: 'pezzo' };
    expect(controllaNelNegozio({ prodotto: mestolo, alimento: false, altri: casalinghi }).filter((p) => p.regola === 'prezzo')).toEqual([]);
    const pentola = { ...mestolo, name: 'Pentola piccola', price: 4.5 };
    expect(controllaNelNegozio({ prodotto: pentola, alimento: false, altri: casalinghi }).filter((p) => p.regola === 'prezzo')).toHaveLength(1);
  });

  it('senza tre simili, la categoria intera vede solo i salti di trenta volte: la virgola persa', () => {
    const casa = [
      { id: 'a', name: 'Ciotola in ceramica', category_id: 'cat-casa', price: 25, unit: 'pezzo' },
      { id: 'b', name: 'Vaso di vetro', category_id: 'cat-casa', price: 30, unit: 'pezzo' },
      { id: 'c', name: 'Cestino in vimini', category_id: 'cat-casa', price: 40, unit: 'pezzo' },
    ];
    const portacandele = (price: number) =>
      controllaNelNegozio({
        prodotto: { id: 'p', name: 'Portacandele in ottone', category_id: 'cat-casa', price, unit: 'pezzo' },
        alimento: false,
        altri: casa,
      }).filter((p) => p.regola === 'prezzo');
    expect(portacandele(1250)[0].dettaglio).toBe(
      "gli altri prodotti della stessa categoria del negozio costano intorno a 30,00 €: forse manca una virgola, o ce n'è una di troppo",
    );
    expect(portacandele(0.9)).toHaveLength(1);
    // Il confine è trenta volte esatte: 900 € su una mediana di 30 € scatta, 899 € no; 1,00 € scatta, 1,01 € no.
    expect(portacandele(900)).toHaveLength(1);
    expect(portacandele(1)).toHaveLength(1);
    expect(portacandele(899)).toEqual([]);
    expect(portacandele(1.01)).toEqual([]);
    // Un robot da cucina fra mestoli e padelle non è un errore: nove volte, non trenta.
    expect(portacandele(249)).toEqual([]);
    // Con tre simili decide il confronto coi simili, non la categoria: taglieri da 100-150 € fra sottobicchieri da pochi euro.
    const cari = [100, 120, 150].map((price, i) => ({ id: `t${i}`, name: `Tagliere ${i}`, category_id: 'cat-casa', price, unit: 'pezzo' }));
    const economici = [2, 3, 4, 5, 6].map((price, i) => ({ id: `s${i}`, name: `Sottobicchiere ${i}`, category_id: 'cat-casa', price, unit: 'pezzo' }));
    expect(prezzo(600, {}, [...cari, ...economici])).toEqual([]);
  });

  it('altra unità, altra sottocategoria, meno di tre simili, o il prodotto stesso: niente confronto', () => {
    expect(prezzo(300, { unit: 'kg' })).toEqual([]);
    expect(prezzo(300, { category_id: 'cat-altro' })).toEqual([]);
    expect(prezzo(300, {}, altri.slice(0, 2))).toEqual([]);
    expect(prezzo(300, {}, [...altri.slice(0, 2), { id: 'p', name: 'Tagliere grande', category_id: 'cat-casa', price: 21, unit: 'pezzo' }])).toEqual([]);
  });
});

describe('⑤ un doppione nel negozio', () => {
  const doppione = (name: string, altri: { id: string; name: string; status?: string }[]) =>
    controllaNelNegozio({ prodotto: { id: 'p', name, category_id: 'c' }, alimento: false, altri }).filter((p) => p.regola === 'doppione');

  it('stesso nome, senza badare a maiuscole, accenti e punteggiatura', () => {
    const [p] = doppione('Torta della Nonna', [{ id: 'x', name: 'torta  della nonnà!', status: 'available' }]);
    expect(p).toMatchObject({ campo: 'nome', colpa: 'negozio' });
    expect(p.dettaglio).toBe("nel negozio c'è già un prodotto con questo nome (in vendita): forse è lo stesso");
    expect(doppione('Torta della Nonna', [{ id: 'x', name: 'Torta della nonna', status: 'sold_out' }])[0].dettaglio).toContain('(esaurito)');
    expect(doppione('Torta della Nonna', [{ id: 'x', name: 'Torta della nonna', status: 'sold' }])[0].dettaglio).toContain('(venduto)');
  });

  it('una bozza non è un doppione: «Elimina» nel pannello mette in bozza, e il panettone dell\'anno scorso aspetta lì', () => {
    expect(doppione('Panettone classico', [{ id: 'x', name: 'Panettone classico', status: 'draft' }])).toEqual([]);
  });

  it('nomi diversi, o il prodotto stesso, non sono doppioni', () => {
    expect(doppione('Torta della Nonna', [{ id: 'x', name: 'Torta della Nonna grande' }])).toEqual([]);
    expect(doppione('Torta della Nonna', [{ id: 'p', name: 'Torta della Nonna' }])).toEqual([]);
  });
});

describe('i falsi allarmi dei due collaudi del 9/12 sera non scattano più', () => {
  it('testi normali di negozi veri passano', () => {
    const normali: [string, boolean, string[]?][] = [
      ['Pistola per silicone professionale', false], ['Pistola termica 2000W', false], ['Pistola giocattolo ad acqua', false],
      ['Pantalone a sigaretta nero', false], ['Giacca color tabacco', false], ['Replica in scala 1:43 della Ferrari', false],
      ['Borsa in pelle ecologica', false], ['Spray che previene la ruggine', false], ['Vite n. 1,5 mm', false],
      ['Torta con noce moscata', true], ['Arance tarocco di Sicilia', true], ['Ring light per selfie', false],
      ['Libro: la ricetta della nonna', false], ['Romanzo con una eroina coraggiosa', false], ['Bici per adulti', false],
      ['Porta farmaci settimanale', false], ['Art. 3456789012', false], ['P.IVA 01234567890', false], ['Cod. 0523123456', false],
      ['Pecorino stagionato, un formaggio deciso', true, ['Pecorino']],
    ];
    for (const [testo, alimento, negozio] of normali) expect(parole(testo, alimento, negozio), testo).toEqual([]);
  });

  it('le varianti trovate dal collaudo del 10/12: parole in mezzo, colori senza «color», materiali', () => {
    for (const testo of [
      'Pistola professionale per silicone', 'Pistola in metallo per cartucce di silicone', 'Borsa in pelle tabacco',
      'Giacca tabacco', 'Bottoni in imitazione corno', 'Erbe medicinali in vaso', 'Fucile affilacoltelli in acciaio',
    ]) {
      expect(parole(testo), testo).toEqual([]);
    }
    // «Uovo di Pasqua» scritto dall'AD non è un allergene inventato.
    expect(parole('Uovo di Pasqua al cioccolato fondente', true)).toEqual([]);
    expect(parole('Con uova fresche di giornata', true)).toEqual(['allergeni:uova']);
  });

  it('le cose vere restano ferme', () => {
    expect(parole('Pistola Beretta')).toEqual(['vietato:pistola']);
    expect(parole('Tabacco da pipa')).toEqual(['vietato:tabacco']);
    expect(parole('Replica Rolex')).toEqual(['vietato:replica']);
    expect(parole('Sigari cubani')).toEqual(['vietato:sigari']);
    expect(parole('Previene il raffreddore')).toEqual(['promessa:previene']);
    expect(parole('Il n. 1 a Piacenza')).toEqual(['promessa:n. 1']);
    expect(parole('Biscotti light', true)).toEqual(['promessa:light']);
    // «frumento» per un «pane» è un ingrediente inventato: la scusa della famiglia vale solo per le parole del tipo.
    expect(parole('Pane di frumento', true, ['Pane'])).toEqual(['allergeni:frumento']);
  });
});

describe('i buchi dei collaudi del 9/12 sera: le varianti comuni ora si vedono', () => {
  it('trattini, sigle col punto, km0, superlativi, «privo di», la barra nei telefoni, il CBD', () => {
    expect(parole('Pane gluten-free', true)).toEqual(['promessa:gluten-free']);
    expect(parole('Salame km0', true)).toEqual(['promessa:km0']);
    expect(parole('Formaggio D.O.P.', true).filter((x) => x.startsWith('promessa'))).toEqual(['promessa:d.o.p.']);
    expect(parole('Il miglior pane della città', true)).toEqual(['promessa:il miglior']);
    expect(parole('Privo di conservanti', true)).toEqual(['promessa:privo di conservanti']);
    expect(parole('Chiamaci allo 0523/123456')).toEqual(['contatti:0523/123456']);
    expect(parole('Olio CBD 10%')).toEqual(['vietato:cbd']);
    expect(parole("Cura l'acne in una settimana")).toEqual(["promessa:cura l'"]);
  });

  it('sotto 10 centesimi al grammo o al millilitro è normale (lo zafferano)', () => {
    const numeri = (valore: number, unita: string) =>
      controllaLaScheda({ testi: [], scrittoDalNegozio: [], alimento: true, prezzo: { valore, dellAd: false, unita } });
    expect(numeri(0.05, 'g')).toEqual([]);
    expect(numeri(0.05, 'ml')).toEqual([]);
    expect(numeri(0.05, 'pezzo')).toEqual([expect.objectContaining({ regola: 'numeri', trovato: 'sotto 10 centesimi' })]);
  });
});

describe('il modulo «Manda le foto» e le regole dell\'AD (secondo collaudo del 9/12 sera)', () => {
  const base = { nome: 'Torta', prezzo: '3,50', foto: ['https://progetto.supabase.co/storage/v1/object/public/products/t.jpg'] };

  it('i pezzi si devono scrivere, in cifre, da 1 a 10.000', () => {
    expect(FotoDelNegozio.safeParse({ ...base, pezzi: '4' })).toMatchObject({ success: true, data: { pezzi: 4 } });
    expect(FotoDelNegozio.safeParse({ ...base, pezzi: '10000' }).success).toBe(true);
    for (const pezzi of [undefined, '', 'tre', '0', '-2', '10001', '1,5', '20.000']) {
      expect(FotoDelNegozio.safeParse({ ...base, pezzi }).success, String(pezzi)).toBe(false);
    }
    // «1.000» e «1,000» sono mille, non uno (collaudo del 10/12).
    expect(FotoDelNegozio.safeParse({ ...base, pezzi: '1.000' })).toMatchObject({ success: true, data: { pezzi: 1000 } });
    expect(FotoDelNegozio.safeParse({ ...base, pezzi: '1,000' })).toMatchObject({ success: true, data: { pezzi: 1000 } });
  });

  it('le regole dell\'AD non ammettono diciture viste in foto, e non dicono più che pubblica il negozio', () => {
    const testo = REGOLE_PER_L_AD.join('\n');
    expect(testo).toMatch(/non scriverle mai, neanche se le vedi in una foto/);
    expect(testo).not.toMatch(/pubblica lui/);
  });
});
