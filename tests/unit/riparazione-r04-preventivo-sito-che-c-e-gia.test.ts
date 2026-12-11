/**
 * R04-007 — Il preventivo non dice «manca il sito» a chi un sito ce l'ha già: né nel blocco «Cosa ci guadagni»
 * né nel perché della fascia consigliata. Chi il sito non ce l'ha lo sente dire ancora.
 */
import { describe, it, expect } from 'vitest';
import { cosaCiGuadagni, cosaManca, fasciaConsigliata, LISTINO, testoAvvisoPreventivo, type Preventivo } from '@/lib/agenzia/preventivo';

const CON_SITO = {
  storeLogo: 'x',
  storeMedia: [],
  prodotti: [],
  socials: { website: 'https://www.esempio.it/' },
  sitoOggi: ['Il tuo sito c’è, e Google l’ha misurato:', 'Velocità 95 su 100.'],
};
const SENZA_SITO = { storeLogo: 'x', storeMedia: [], prodotti: [], socials: {} };

describe('R04-007 il preventivo e il sito che c\'è già', () => {
  it('«Cosa ci guadagni» non dice «Non hai ancora un sito tutto tuo» a chi ha un sito', () => {
    const righe = cosaManca(CON_SITO);
    expect(righe.some((r) => r.id === 'sito_web'), 'la voce del sito resta, con com\'è oggi').toBe(true);
    expect(cosaCiGuadagni(righe, 'bar').oggi.join(' ')).not.toMatch(/Non hai ancora un sito/);
  });

  it('il perché della fascia non dice che mancano foto e «sito web» a chi il sito ce l\'ha', () => {
    const perche = fasciaConsigliata(CON_SITO, cosaManca(CON_SITO)).perche;
    expect(perche).not.toMatch(/mancano[^:]*sito web/);
    expect(perche).toMatch(/sito che hai già|Il tuo sito c’è/);
    expect(perche, 'il sito che c\'è non si promette di rifarlo').not.toMatch(/si può rifare/);
  });

  it('con solo il sito che c\'è, il perché della fascia non dice che si rifà', () => {
    const righe = cosaManca(CON_SITO).filter((r) => r.id !== 'foto_video');
    const perche = fasciaConsigliata(CON_SITO, righe).perche;
    expect(perche).toMatch(/sito che hai già|Il tuo sito c’è/);
    expect(perche).not.toMatch(/si può rifare/);
  });

  it('controprova: chi non ha il sito lo sente dire, in tutte e due le frasi', () => {
    const righe = cosaManca(SENZA_SITO);
    expect(cosaCiGuadagni(righe, 'bar').oggi.join(' ')).toMatch(/Non hai ancora un sito tutto tuo/);
    expect(fasciaConsigliata(SENZA_SITO, righe).perche).toMatch(/mancano foto e video e sito web/);
  });
});

/**
 * Collaudo K03: il perché della fascia non deve dire cosa si fa col sito in un modo che l'offerta della pagina
 * smentisce (l'offerta lo rifà col Business per un sito medio o semplice, col pregio anche il Base lo collega),
 * e l'avviso agli amministratori non deve mettere fra le cose che mancano il sito che c'è già.
 */
describe('R04-007 il perché e l\'avviso non contraddicono l\'offerta sul sito che c\'è', () => {
  const avvisoDi = (dati: typeof CON_SITO | typeof SENZA_SITO) => {
    const righe = cosaManca(dati).map((v) => ({ ...v, titolo: LISTINO[v.id].titolo, descrizione: LISTINO[v.id].descrizione }));
    const preventivo = {
      numero: 'P-1', attivita: 'Bar Prova', consigliato: 'business', righe,
      prezzi: { base: 10000, business: 30000, premium: 60000 },
    } as unknown as Preventivo;
    return testoAvvisoPreventivo(preventivo, null);
  };

  it('il perché non promette di collegare né di rifare il sito: dice solo che il Business ci lavora più del Base', () => {
    for (const righe of [cosaManca(CON_SITO), cosaManca(CON_SITO).filter((r) => r.id !== 'foto_video')]) {
      const perche = fasciaConsigliata(CON_SITO, righe).perche;
      expect(perche).not.toMatch(/colleghiamo|collega alla vetrina|rifà|rifare/i);
      expect(perche).toMatch(/più (del|che col) Base/);
    }
  });

  it('l\'avviso agli amministratori non mette il sito che c\'è fra le cose che mancano', () => {
    const avviso = avvisoDi(CON_SITO);
    expect(avviso).not.toMatch(/mancano:[^.]*Sito web/);
    expect(avviso).toMatch(/Alla vetrina mancano: Foto e video/);
    expect(avviso).toMatch(/Il sito c’è già\./);
  });

  it('controprova: a chi il sito non ce l\'ha l\'avviso dice ancora che manca', () => {
    const avviso = avvisoDi(SENZA_SITO);
    expect(avviso).toMatch(/mancano:[^.]*Sito web professionale/);
    expect(avviso).not.toMatch(/Il sito c’è già/);
  });
});
