/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, afterEach } from 'vitest';
import type { ComponentType } from 'react';
import { monta } from './aiuti/monta-componente';
import { accendi } from './aiuti/schermo';
import { chiudiIlCruscotto, statisticheDelCruscotto } from './aiuti/cruscotto-del-negozio';
import { TESTI_RIQUADRO } from '@/lib/agenzia/riquadro-abbonamento';

/**
 * 4/12/2026 — IL NEGOZIO APPROVATO MA NASCOSTO NON LEGGE «NEGOZIO ATTIVO», E NON GLI SI CHIEDE UN PEDAGGIO.
 *
 * Un negozio iscritto da /sell e approvato, senza abbonamento, il database non lo mette in vetrina
 * (`negozio_in_vetrina` falso). Il cruscotto gli diceva nello stesso schermo «La tua vetrina non è ancora visibile…
 * Scegli un abbonamento: appena è attivo, la tua vetrina va online» e, sotto il nome, «Negozio attivo». Ma stare su
 * MyCity è gratis: la pillola deve dire il vero, e il riquadro offrire l'abbonamento come servizio in più.
 */

/** Il negozio finto: approvato, e il database risponde `inVetrina` alla domanda sulla vetrina. */
function apri(inVetrina: boolean | null) {
  const statistiche = statisticheDelCruscotto();
  const g = globalThis as Record<string, unknown>;
  g.__PROFILO__ = { isSeller: true, profile: { id: 'negozio-1', store_name: 'Fiori di Lia', is_approved: true } };
  g.__DATI_QUERY__ = (o: { queryKey?: readonly unknown[] }) => {
    const k = Array.isArray(o?.queryKey) ? o.queryKey : [];
    if (k[0] === 'seller' && k[1] === 'stats') return statistiche;
    if (k[0] === 'seller' && k[1] === 'in-vetrina') return inVetrina;
    return undefined;
  };
}

const fascia = (radice: Element) => radice.querySelector('section[class*="bg-gradient-to-br"]')?.textContent ?? '';

describe('la pillola sotto il nome del negozio, in cruscotto', () => {
  afterEach(chiudiIlCruscotto);

  it('approvato ma nascosto ai clienti: non dice «Negozio attivo», dice che non si vede ancora', async () => {
    apri(false);
    const mod = await monta('app/seller/dashboard/page.tsx');
    const s = accendi(mod.default as ComponentType);
    const testo = fascia(s.radice);
    expect(testo).toContain('Fiori di Lia');
    expect(testo, 'il negozio nascosto legge che è attivo').not.toContain('Negozio attivo');
    expect(testo).toContain('Approvato, non ancora visibile sul marketplace');
    s.smonta();
  }, 120000);

  it('approvato e in vetrina: «Negozio attivo», come prima', async () => {
    apri(true);
    const mod = await monta('app/seller/dashboard/page.tsx');
    const s = accendi(mod.default as ComponentType);
    expect(fascia(s.radice)).toContain('Negozio attivo');
    s.smonta();
  }, 120000);

  it('se il database non ha risposto non promette niente: dice solo «approvato»', async () => {
    apri(null);
    const mod = await monta('app/seller/dashboard/page.tsx');
    const s = accendi(mod.default as ComponentType);
    const testo = fascia(s.radice);
    expect(testo).not.toContain('Negozio attivo');
    expect(testo).toContain('Negozio approvato');
    s.smonta();
  }, 120000);
});

describe('il riquadro della vetrina nascosta: MyCity è gratis, l’abbonamento è un servizio in più', () => {
  afterEach(chiudiIlCruscotto);

  it('non dice che la vetrina va online pagando, e manda a scriverci', async () => {
    expect(TESTI_RIQUADRO.nascostaSotto).not.toMatch(/appena è attivo, la tua vetrina va online/);
    expect(TESTI_RIQUADRO.nascostaSotto).toContain('gratis');
    expect(TESTI_RIQUADRO.nascostaSotto).toContain('servizio in più');

    // Senza i dati dei servizi resta il riquadro corto della demo: anche lì niente pedaggio, e c'è l'Aiuto.
    apri(false);
    const mod = await monta('components/seller/RiquadroAbbonamento.tsx');
    const s = accendi(mod.default as ComponentType, { posizione: 'cima' });
    const q = s.radice.querySelector('[data-testid="riquadro-abbonamento"]');
    expect(q?.textContent).toContain('La tua vetrina non è ancora visibile sul marketplace');
    expect(q?.textContent).toContain('Stare su MyCity è gratis');
    expect(q?.querySelector('a[href="/seller/help"]'), 'manca il modo di chiedere la vetrina gratis').not.toBeNull();
    s.smonta();
  }, 120000);
});
