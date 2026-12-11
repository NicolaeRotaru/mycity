import { describe, it, expect } from 'vitest';
import { cheIndirizzoNostro, eUnHostNostro, eUnIndirizzoDeiNostriSiti, senzaIlNostroSito, sitoScrittoSuo } from '@/lib/agenzia/indirizzi-nostri';
import * as conta from '@/lib/agenzia/sito-del-pulsante-conta';
import { controllaCanali } from '@/lib/agenzia/canali';

/**
 * L'INDIRIZZO DI UN SITO FATTO DA MYCITY — ottavo collaudo (M-B), 10/12/2026.
 *
 * Il negozio può scrivere in «I tuoi canali» l'indirizzo del sito che ha generato col pulsante. Prima valeva come «il
 * sito suo, fatto da altri»: l'offerta proponeva di rifarlo e Google lo misurava. La funzione che lo riconosce è una
 * sola (lib/agenzia/indirizzi-nostri.ts): qui si prova che riconosce i nostri siti e solo quelli.
 *
 * Nono collaudo, 10/12/2026: qualunque `/sito/` sul nostro dominio è nostro, anche senza il nome o le 8 cifre (B m-2:
 * prima valeva come «sito suo» e mostrava «Analizza il mio sito»). E sono nostri solo gli indirizzi veri: il dominio
 * del marketplace e il progetto su Vercel; `mycity.it` no (A-3).
 */
describe('ottavo collaudo (M-B): riconoscere un sito fatto da MyCity', () => {
  it.each([
    'https://www.mycity-marketplace.com/sito/forno-di-prova-0de1905e',
    'https://mycity-marketplace.com/sito/forno-di-prova-0de1905e',
    'www.mycity-marketplace.com/sito/forno-di-prova-0de1905e',
    'HTTPS://WWW.MYCITY-MARKETPLACE.COM/SITO/FORNO-DI-PROVA-0DE1905E',
    'https://www.mycity-marketplace.com/sito/forno-di-prova-0de1905e/',
    'https://www.mycity-marketplace.com/sito/forno-di-prova-0de1905e/chi-siamo',
    'https://www.mycity-marketplace.com/sito/forno-di-prova-0de1905e?da=instagram',
    'https://www.mycity-marketplace.com./sito/forno-di-prova-0de1905e',
    'http://www.mycity-marketplace.com/sito/raquel-cafe-ffb27af9',
    'https://mycity-git-anteprima-nicolaerotarus-projects.vercel.app/sito/forno-di-prova-0de1905e',
    'https://www.mycity-marketplace.com/sito/0de1905e',
    '  https://www.mycity-marketplace.com/sito/forno-di-prova-0de1905e  ',
    'https://www.mycity-marketplace.com/sito/',
    'https://www.mycity-marketplace.com/sito/forno-di-prova',
    'https://www.mycity-marketplace.com/sito',
    'https://mycity-git-main-nicolaerotarus-projects.vercel.app/sito/forno-di-prova-0de1905e',
    'https://mycity-phi.vercel.app/sito/caffe',
  ])('%s è uno dei nostri siti', (indirizzo) => {
    expect(eUnIndirizzoDeiNostriSiti(indirizzo)).toBe(true);
    expect(sitoScrittoSuo(indirizzo)).toBe(false);
  });

  it.each([
    ['il sito suo', 'https://www.fornodiprova.it'],
    ['il sito suo con /sito/ nel percorso', 'https://www.fornodiprova.it/sito/menu-20240101'],
    ['un dominio che finisce come il nostro', 'https://notmycity-marketplace.com/sito/forno-di-prova-0de1905e'],
    ['un dominio che contiene il nostro', 'https://mycity-marketplace.com.truffa.it/sito/forno-di-prova-0de1905e'],
    ['la vetrina su MyCity', 'https://www.mycity-marketplace.com/store/forno-di-prova'],
    ['la home del marketplace', 'https://www.mycity-marketplace.com/'],
    ['un dominio che non sappiamo nostro (mycity.it)', 'https://mycity.it/sito/forno-di-prova-0de1905e'],
    ['un sito di altri su Vercel sotto /sito/', 'https://forno-rossi.vercel.app/sito/menu-20240101'],
    ['un progetto Vercel che finisce col nostro nome', 'https://forno-mycity.vercel.app/sito/forno-di-prova-0de1905e'],
    ['il nostro indirizzo dentro un altro', 'https://evil.it/?u=https://www.mycity-marketplace.com/sito/forno-di-prova-0de1905e'],
    ['un sito su Vercel che non sta sotto /sito/', 'https://forno-di-prova.vercel.app/'],
    // Decimo collaudo (A D1): i nomi su vercel.app sono di tutto il mondo. `mycity.vercel.app` è di qualcun altro.
    ['mycity.vercel.app, che non è del progetto', 'https://mycity.vercel.app/sito/caffe'],
    ['un nome che comincia con mycity-, di altri', 'https://mycity-bakery.vercel.app/sito/chi-siamo'],
    ['un testo che non è un indirizzo', 'Non ho un sito'],
  ])('%s non è uno dei nostri siti', (_c, indirizzo) => {
    expect(eUnIndirizzoDeiNostriSiti(indirizzo)).toBe(false);
  });

  it('vuoto o di un tipo strano: né nostro né suo', () => {
    for (const v of ['', '   ', null, undefined, 5, {}, []]) {
      expect(eUnIndirizzoDeiNostriSiti(v)).toBe(false);
      expect(sitoScrittoSuo(v)).toBe(false);
    }
    expect(sitoScrittoSuo('https://www.fornodiprova.it')).toBe(true);
  });

  it('l’indirizzo scritto non dice mai «sito del pulsante»: lo dice solo la riga del negozio (nono collaudo, G-1)', () => {
    expect('contaComeSitoDelPulsante' in conta, 'la funzione che contava l’indirizzo scritto come sito del pulsante non c’è più').toBe(false);
    expect('IL_SITO_DEL_PULSANTE_CONTA' in conta, 'l’interruttore non c’è più: il sito del pulsante conta sempre (Nicola, 10/12 alle 22:10)').toBe(false);
  });

  it.each([
    ['https://www.mycity-marketplace.com/store/0de1905e-1111-4222-8333-444455556666', 'vetrina'],
    // Decimo collaudo (B M-1): la pagina principale e le altre pagine del marketplace non sono una vetrina.
    ['https://www.mycity-marketplace.com/', 'pagina'],
    ['https://www.mycity-marketplace.com/negozio/forno-di-prova-0de1905e', 'pagina'],
    ['https://www.mycity-marketplace.com/seller/servizi/sito_web', 'pagina'],
    ['https://www.mycity-marketplace.com/store', 'pagina'],
    ['https://www.mycity-marketplace.com/sito/forno-di-prova-0de1905e', 'sito'],
    // Decimo collaudo (A D1): `/%73ito/` è `/sito/` per il browser.
    ['https://www.mycity-marketplace.com/%73ito/forno-di-prova-0de1905e', 'sito'],
    ['https://mycity-abc123-nicolaerotarus-projects.vercel.app/store/x', 'vetrina'],
    ['https://mycity-abc123-nicola.vercel.app/store/x', null],
    ['https://www.fornodiprova.it/store/x', null],
  ])('%s → %s', (indirizzo, atteso) => {
    expect(cheIndirizzoNostro(indirizzo)).toBe(atteso);
  });

  it.each([
    ['mycity-marketplace.com', true],
    ['www.mycity-marketplace.com', true],
    ['WWW.MYCITY-MARKETPLACE.COM.', true],
    // Decimo collaudo (A D1): solo i nomi davvero del progetto. `mycity.vercel.app` e `mycity-palestra.vercel.app` sono
    // nomi liberi nel mondo: un negozio che li scrive scrive il suo sito.
    ['mycity.vercel.app', false],
    ['mycity-phi.vercel.app', true],
    ['mycity-git-main-nicola.vercel.app', false],
    ['mycity-git-main-nicolaerotarus-projects.vercel.app', true],
    ['mycity-abc123-nicolaerotarus-projects.vercel.app', true],
    ['mycity-palestra.vercel.app', false],
    ['mycity-pizzeria-piacenza.vercel.app', false],
    // Un'altra pubblicazione della nostra squadra su Vercel (il nome della squadra nell'indirizzo): è nostra anche
    // se non comincia con «mycity» (la stessa regola che vieta di darla a un cliente, sito-finito/dominio.ts).
    ['pannello-git-main-nicolaerotarus-projects.vercel.app', true],
    ['mycity.it', false],
    ['notmycity-marketplace.com', false],
    ['mycity-marketplace.com.evil.it', false],
    ['mycityx.vercel.app', false],
    ['forno-mycity.vercel.app', false],
    ['mycity-x.evil.vercel.app', false],
    ['vercel.app', false],
  ])('l’host %s è nostro: %s (A-3)', (host, atteso) => {
    expect(eUnHostNostro(host)).toBe(atteso);
  });

  it('i canali senza il nostro indirizzo: il resto resta, l’originale non si tocca', () => {
    const canali = { instagram: 'forno', website: 'https://www.mycity-marketplace.com/sito/forno-di-prova-0de1905e' };
    expect(senzaIlNostroSito(canali)).toEqual({ instagram: 'forno' });
    expect(canali.website, 'l’oggetto di partenza resta com’era').toBe('https://www.mycity-marketplace.com/sito/forno-di-prova-0de1905e');
    const suoi = { instagram: 'forno', website: 'https://www.fornodiprova.it' };
    expect(senzaIlNostroSito(suoi)).toBe(suoi);
    expect(senzaIlNostroSito(null)).toBeNull();
  });

  it('«I tuoi canali» accetta ancora il nostro indirizzo: non lo rifiuta in silenzio (collaudo 7-B)', () => {
    const e = controllaCanali({ website: 'https://www.mycity-marketplace.com/sito/forno-di-prova-0de1905e' });
    expect(e.ok, JSON.stringify(e)).toBe(true);
    if (e.ok) expect(e.canali.website).toBe('https://www.mycity-marketplace.com/sito/forno-di-prova-0de1905e');
  });
});
