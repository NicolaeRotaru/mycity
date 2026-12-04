/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, afterEach } from 'vitest';
import type { ComponentType } from 'react';
import { monta } from './aiuti/monta-componente';
import { accendi } from './aiuti/schermo';
import { chiudiIlCruscotto, statisticheDelCruscotto } from './aiuti/cruscotto-del-negozio';

/**
 * 4/12/2026 — PROFILO E CRUSCOTTO DICONO LA STESSA COSA VERA SULLA VETRINA.
 *
 * Il negozio approvato in modalità demo (`negozio_in_vetrina` falso) leggeva nel Profilo «Negozio attivo · I tuoi
 * prodotti sono visibili nel marketplace», mentre il cruscotto gli diceva che la vetrina non si vede: aspettava ordini
 * che non potevano arrivare. Ora le due pagine leggono la stessa regola e scrivono la stessa scritta.
 */

const NEGOZIO = { id: 'negozio-1', role: 'seller', store_name: 'Fiori di Lia', is_approved: true, approval_status: 'approved' };

function apri(inVetrina: boolean | null) {
  const statistiche = statisticheDelCruscotto();
  const g = globalThis as Record<string, unknown>;
  g.__PROFILO__ = { isSeller: true, profile: NEGOZIO };
  g.__DATI_QUERY__ = (o: { queryKey?: readonly unknown[] }) => {
    const k = Array.isArray(o?.queryKey) ? o.queryKey : [];
    if (k[0] === 'seller' && k[1] === 'stats') return statistiche;
    if (k[0] === 'seller' && k[1] === 'profile') return NEGOZIO;
    if (k[0] === 'seller' && k[1] === 'in-vetrina') return inVetrina;
    return undefined;
  };
}

async function leggi(file: string): Promise<string> {
  const mod = await monta(file);
  const s = accendi(mod.default as ComponentType);
  const testo = s.radice.textContent ?? '';
  s.smonta();
  return testo;
}

describe('il Profilo del negozio in modalità demo', () => {
  afterEach(chiudiIlCruscotto);

  it('non dice che i prodotti sono visibili quando il database lo tiene fuori dalla vetrina', async () => {
    apri(false);
    const profilo = await leggi('app/seller/profile/page.tsx');
    expect(profilo, 'il Profilo promette una vetrina che i clienti non vedono').not.toContain('I tuoi prodotti sono visibili nel marketplace');
    expect(profilo).not.toContain('Negozio attivo');
    expect(profilo).toContain('Approvato, non ancora visibile sul marketplace');
    expect(profilo).toContain('Stare su MyCity è gratis');
  }, 120000);

  it('e dice la stessa cosa della pillola del cruscotto', async () => {
    apri(false);
    const profilo = await leggi('app/seller/profile/page.tsx');
    const cruscotto = await leggi('app/seller/dashboard/page.tsx');
    expect(cruscotto).toContain('Approvato, non ancora visibile sul marketplace');
    expect(profilo).toContain('Approvato, non ancora visibile sul marketplace');
  }, 120000);

  it('in vetrina: «Negozio attivo · I tuoi prodotti sono visibili», come prima', async () => {
    apri(true);
    const profilo = await leggi('app/seller/profile/page.tsx');
    expect(profilo).toContain('Negozio attivo · I tuoi prodotti sono visibili nel marketplace');
  }, 120000);

  it('se il database non ha risposto non promette la vetrina', async () => {
    apri(null);
    const profilo = await leggi('app/seller/profile/page.tsx');
    expect(profilo).not.toContain('I tuoi prodotti sono visibili nel marketplace');
    expect(profilo).toContain('Negozio approvato');
  }, 120000);
});
