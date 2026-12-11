/**
 * R04-007 — Il preventivo non dice «manca il sito» a chi un sito ce l'ha già: né nel blocco «Cosa ci guadagni»
 * né nel perché della fascia consigliata. Chi il sito non ce l'ha lo sente dire ancora.
 */
import { describe, it, expect } from 'vitest';
import { cosaCiGuadagni, cosaManca, fasciaConsigliata } from '@/lib/agenzia/preventivo';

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
    expect(perche, 'il sito che c\'è non si rifà: si collega alla vetrina').not.toMatch(/si può rifare/);
  });

  it('con solo il sito che c\'è, il perché della fascia dice che lo colleghiamo, non che si rifà', () => {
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
