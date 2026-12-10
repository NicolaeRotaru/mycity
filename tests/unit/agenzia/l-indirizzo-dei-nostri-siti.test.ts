import { describe, it, expect } from 'vitest';
import { contaComeSitoDelPulsante, eUnIndirizzoDeiNostriSiti, senzaIlNostroSito, sitoScrittoSuo } from '@/lib/agenzia/sito-del-pulsante-conta';
import { controllaCanali } from '@/lib/agenzia/canali';

/**
 * L'INDIRIZZO DI UN SITO FATTO DA MYCITY — ottavo collaudo (M-B), 10/12/2026.
 *
 * Il negozio può scrivere in «I tuoi canali» l'indirizzo del sito che ha generato col pulsante. Prima valeva come «il
 * sito suo, fatto da altri»: l'offerta proponeva di rifarlo e Google lo misurava. La funzione che lo riconosce è una
 * sola (lib/agenzia/sito-del-pulsante-conta.ts): qui si prova che riconosce i nostri siti e solo quelli.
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
    'https://mycity.it/sito/forno-di-prova-0de1905e',
    'https://mycity-marketplace-git-anteprima-mycity.vercel.app/sito/forno-di-prova-0de1905e',
    'https://www.mycity-marketplace.com/sito/0de1905e',
    '  https://www.mycity-marketplace.com/sito/forno-di-prova-0de1905e  ',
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
    ['/sito senza indirizzo', 'https://www.mycity-marketplace.com/sito/'],
    ['/sito con un pezzo che non finisce con 8 cifre', 'https://www.mycity-marketplace.com/sito/forno-di-prova'],
    ['un sito su Vercel che non sta sotto /sito/', 'https://forno-di-prova.vercel.app/'],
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

  it('con l’interruttore acceso il nostro indirizzo conta come sito del pulsante, il sito suo no', () => {
    expect(contaComeSitoDelPulsante('https://www.mycity-marketplace.com/sito/forno-di-prova-0de1905e')).toBe(true);
    expect(contaComeSitoDelPulsante('https://www.fornodiprova.it')).toBe(false);
    expect(contaComeSitoDelPulsante('')).toBe(false);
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
