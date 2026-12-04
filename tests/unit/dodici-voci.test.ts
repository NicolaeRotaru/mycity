import { describe, it, expect } from 'vitest';
import { dodiciVoci, VOCI, SOGLIA_LIVELLO_BASE, type SegnaliNegozio } from '@/lib/digitalizzazione/dodici-voci';

/**
 * 4/12/2026 — LE DODICI VOCI EUROPEE NEL PANNELLO DEL NEGOZIO.
 *
 * Il numero lo legge un negoziante, e magari lo allega a una domanda di contributo: queste prove
 * dicono che una voce conta solo quando è vera nei suoi dati, e mai per gentilezza.
 */

const gratis: SegnaliNegozio = { sitoWeb: null, social: [], abbonamentoPagato: false, haVenduto: false, schedaDallaFotoAccesa: false };
const stato = (s: SegnaliNegozio, voce: (typeof VOCI)[number]) => dodiciVoci(s).righe.find((r) => r.voce === voce)?.stato;

describe('le dodici voci europee', () => {
  it('sono dodici, ognuna una volta sola', () => {
    const { righe } = dodiciVoci(gratis);
    expect(righe).toHaveLength(12);
    expect(new Set(righe.map((r) => r.voce)).size).toBe(12);
  });

  it('un negozio appena iscritto, senza canali e senza ordini, ha 1 punto: la pagina Andamento', () => {
    const v = dodiciVoci(gratis);
    expect(v.punti).toBe(1);
    expect(stato(gratis, 'analisi')).toBe('si');
    expect(v.livelloBase).toBe(false);
    expect(v.puntiConAbbonamento).toBe(3);
  });

  it('la vetrina su MyCity non vale come sito: senza indirizzo il sito arriva con un abbonamento', () => {
    expect(stato(gratis, 'sito')).toBe('con_abbonamento');
  });

  it('il forno che ha venduto ha 2 punti; con Base, sito e Instagram scritti sale a 5 ed è al livello base', () => {
    const forno = { ...gratis, haVenduto: true };
    expect(dodiciVoci(forno).punti).toBe(2);
    const fornoBase = { ...forno, abbonamentoPagato: true, sitoWeb: 'https://www.ilforno.it', social: ['ilforno', null] };
    const v = dodiciVoci(fornoBase);
    expect(v.punti).toBe(5);
    expect(v.livelloBase).toBe(true);
    expect(v.puntiConAbbonamento).toBe(0);
  });

  it('con l’abbonamento ma senza indirizzi scritti, sito e social restano a metà: non si regala il punto', () => {
    const s = { ...gratis, abbonamentoPagato: true, haVenduto: true };
    expect(stato(s, 'sito')).toBe('a_meta');
    expect(stato(s, 'social')).toBe('a_meta');
    expect(stato(s, 'servizio_pagato')).toBe('si');
    expect(dodiciVoci(s).punti).toBe(3);
  });

  it('un indirizzo fatto di soli spazi non conta come sito', () => {
    expect(stato({ ...gratis, sitoWeb: '   ', social: ['  '] }, 'sito')).toBe('con_abbonamento');
    expect(stato({ ...gratis, social: ['  '] }, 'social')).toBe('con_abbonamento');
  });

  it('vendite non note (solo 30 giorni letti, a zero): la voce non conta e lo dice, invece di scrivere «mai»', () => {
    const r = dodiciVoci({ ...gratis, haVenduto: null }).righe.find((x) => x.voce === 'vendite_privati');
    expect(r?.stato).toBe('a_meta');
    expect(r?.spiegazione).toMatch(/ultimi 30 giorni/i);
  });

  it('le voci a metà, quelle che MyCity non ha ancora e quelle del negozio non contano mai, nemmeno nel negozio più completo', () => {
    const tutto: SegnaliNegozio = { sitoWeb: 'https://x.it', social: ['x'], abbonamentoPagato: true, haVenduto: true, schedaDallaFotoAccesa: true };
    const v = dodiciVoci(tutto);
    for (const voce of ['vendite_un_percento', 'clienti', 'gestionale', 'scheda_dalla_foto', 'servizio_pagato_avanzato', 'collaboratori', 'linea'] as const) {
      expect(v.righe.find((r) => r.voce === voce)?.stato).not.toBe('si');
    }
    expect(v.punti).toBe(5);
    expect(SOGLIA_LIVELLO_BASE).toBe(4);
  });

  it('accesa o spenta, la scheda dalla foto non dà il punto da sola: conta quando la si usa', () => {
    expect(stato(gratis, 'scheda_dalla_foto')).toBe('non_ancora');
    expect(stato({ ...gratis, schedaDallaFotoAccesa: true }, 'scheda_dalla_foto')).toBe('a_meta');
  });

  it('col negoziante non si parla di tecnologia né di intelligenza artificiale (CONTESTO_BUSINESS.md §2.1)', () => {
    const tutto: SegnaliNegozio = { sitoWeb: 'https://x.it', social: ['x'], abbonamentoPagato: true, haVenduto: true, schedaDallaFotoAccesa: true };
    const testi = [...dodiciVoci(gratis).righe, ...dodiciVoci(tutto).righe].flatMap((r) => [r.titolo, r.spiegazione]).join(' \n ');
    expect(testi).not.toMatch(/tecnologi|intelligenza artificiale/i);
    // Maiuscole e senza /i: «ai cittadini» e «hai» sono italiano, non la sigla.
    expect(testi).not.toMatch(/\b(IA|AI)\b/);
  });
});
