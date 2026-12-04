import { describe, it, expect } from 'vitest';
import { dodiciVoci, eLaVetrinaSuMyCity, haGiaVenduto, VOCI, SOGLIA_LIVELLO_BASE, type SegnaliNegozio } from '@/lib/digitalizzazione/dodici-voci';

/**
 * 4/12/2026 — LE DODICI VOCI EUROPEE NEL PANNELLO DEL NEGOZIO.
 *
 * Il numero lo legge un negoziante, e magari lo allega a una domanda di contributo: queste prove
 * dicono che una voce conta solo quando è vera nei suoi dati, e mai per gentilezza. Il collaudo
 * del 4/12 ha bocciato il primo giro su tre punti, che qui hanno ognuno la sua prova: il punto
 * dei dati regalato a chi non ha venduto, le vendite ai privati contate senza la soglia dell'1%,
 * l'invito a pagare rivolto a chi l'abbonamento lo sta già pagando in ritardo.
 */

const gratis: SegnaliNegozio = { sitoWeb: null, social: [], abbonamento: 'nessuno', haVenduto: false, schedaDallaFotoAccesa: false };
const stato = (s: SegnaliNegozio, voce: (typeof VOCI)[number]) => dodiciVoci(s).righe.find((r) => r.voce === voce)?.stato;

describe('le dodici voci europee', () => {
  it('sono dodici, ognuna una volta sola', () => {
    const { righe } = dodiciVoci(gratis);
    expect(righe).toHaveLength(12);
    expect(new Set(righe.map((r) => r.voce)).size).toBe(12);
  });

  it('un negozio appena iscritto, senza canali e senza ordini, ha 0 punti: nemmeno i dati, che non ci sono', () => {
    const v = dodiciVoci(gratis);
    expect(v.punti).toBe(0);
    expect(stato(gratis, 'analisi')).toBe('a_meta');
    expect(v.livelloBase).toBe(false);
    expect(v.puntiConAbbonamento).toBe(3);
  });

  it('il forno che ha venduto: 1 punto (i dati delle vendite); le vendite ai privati dipendono dall’1% dell’incasso', () => {
    const forno = { ...gratis, haVenduto: true };
    expect(dodiciVoci(forno).punti).toBe(1);
    expect(stato(forno, 'analisi')).toBe('si');
    expect(stato(forno, 'vendite_privati')).toBe('dipende_da_te');
    expect(stato(forno, 'vendite_un_percento')).toBe('dipende_da_te');
  });

  it('col Base pagato e sito e Instagram scritti, il forno sale a 4: il livello base, e nessun invito a pagare', () => {
    const v = dodiciVoci({ ...gratis, haVenduto: true, abbonamento: 'pagato', sitoWeb: 'https://www.ilforno.it', social: ['ilforno', null] });
    expect(v.punti).toBe(4);
    expect(v.punti).toBe(SOGLIA_LIVELLO_BASE);
    expect(v.livelloBase).toBe(true);
    expect(v.puntiConAbbonamento).toBe(0);
  });

  it('con l’abbonamento ma senza indirizzi scritti, sito e social restano a metà: non si regala il punto', () => {
    const s = { ...gratis, abbonamento: 'pagato' as const, haVenduto: true };
    expect(stato(s, 'sito')).toBe('a_meta');
    expect(stato(s, 'social')).toBe('a_meta');
    expect(stato(s, 'servizio_pagato')).toBe('si');
    expect(dodiciVoci(s).punti).toBe(2);
  });

  it('un abbonamento regalato non vale come servizio pagato, ma chi ce l’ha non viene invitato a sceglierne uno', () => {
    const s = { ...gratis, abbonamento: 'regalato' as const };
    expect(stato(s, 'servizio_pagato')).toBe('a_meta');
    expect(dodiciVoci(s).puntiConAbbonamento).toBe(0);
  });

  it('la vetrina su MyCity non vale come sito, nemmeno se il titolare ne incolla l’indirizzo; il sito fatto da noi su /sito/ sì', () => {
    expect(stato(gratis, 'sito')).toBe('con_abbonamento');
    expect(stato({ ...gratis, sitoWeb: 'https://www.mycity-marketplace.com/store/pane-quotidiano' }, 'sito')).toBe('con_abbonamento');
    expect(stato({ ...gratis, sitoWeb: 'mycity.it/negozi/pane' }, 'sito')).toBe('con_abbonamento');
    expect(stato({ ...gratis, sitoWeb: 'https://www.mycity-marketplace.com/sito/raquel-cafe-ffb27af9' }, 'sito')).toBe('si');
    expect(eLaVetrinaSuMyCity('https://notmycity.it/store/x')).toBe(false);
    expect(eLaVetrinaSuMyCity('https://shop.mycity.it/x')).toBe(true);
  });

  it('un indirizzo fatto di soli spazi non conta come sito né come social', () => {
    expect(stato({ ...gratis, sitoWeb: '   ' }, 'sito')).toBe('con_abbonamento');
    expect(stato({ ...gratis, social: ['  '] }, 'social')).toBe('con_abbonamento');
  });

  it('vendite non note (solo 30 giorni letti, a zero): la voce non conta e lo dice, invece di scrivere «mai»', () => {
    const r = dodiciVoci({ ...gratis, haVenduto: null }).righe.find((x) => x.voce === 'vendite_privati');
    expect(r?.stato).toBe('a_meta');
    expect(r?.spiegazione).toMatch(/ultimi 30 giorni/i);
  });

  it('«ha già venduto?» legge il conteggio di sempre; senza, uno zero dei trenta giorni vuol dire «non so»', () => {
    expect(haGiaVenduto(3, 0)).toBe(true);
    expect(haGiaVenduto(0, 0)).toBe(false);
    expect(haGiaVenduto(undefined, 2)).toBe(true);
    expect(haGiaVenduto(undefined, 0)).toBeNull();
    expect(haGiaVenduto('7', 0)).toBeNull();
  });

  it('le voci a metà, quelle che MyCity non ha ancora e quelle del negozio non contano mai, nemmeno nel negozio più completo', () => {
    const tutto: SegnaliNegozio = { sitoWeb: 'https://x.it', social: ['x'], abbonamento: 'pagato', haVenduto: true, schedaDallaFotoAccesa: true };
    const v = dodiciVoci(tutto);
    for (const voce of ['vendite_privati', 'vendite_un_percento', 'clienti', 'gestionale', 'scheda_dalla_foto', 'servizio_pagato_avanzato', 'collaboratori', 'linea'] as const) {
      expect(v.righe.find((r) => r.voce === voce)?.stato).not.toBe('si');
    }
    expect(v.punti).toBe(4);
  });

  it('accesa o spenta, la scheda dalla foto non dà il punto da sola: conta quando la si usa', () => {
    expect(stato(gratis, 'scheda_dalla_foto')).toBe('non_ancora');
    expect(stato({ ...gratis, schedaDallaFotoAccesa: true }, 'scheda_dalla_foto')).toBe('a_meta');
  });

  it('col negoziante non si parla di tecnologia né di intelligenza artificiale (CONTESTO_BUSINESS.md §2.1)', () => {
    const tutto: SegnaliNegozio = { sitoWeb: 'https://x.it', social: ['x'], abbonamento: 'pagato', haVenduto: true, schedaDallaFotoAccesa: true };
    const testi = [gratis, tutto, { ...gratis, abbonamento: 'regalato' as const, haVenduto: null }]
      .flatMap((s) => dodiciVoci(s).righe)
      .flatMap((r) => [r.titolo, r.spiegazione])
      .join(' \n ');
    expect(testi).not.toMatch(/tecnologi|intelligenza artificiale/i);
    // Maiuscole e senza /i: «ai cittadini» e «hai» sono italiano, non la sigla.
    expect(testi).not.toMatch(/\b(IA|AI)\b/);
  });
});
