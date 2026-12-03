/**
 * 3/12/2026 — «Via Roma 10, Piacenza» → «Indirizzo non trovato» (Nicola, iscrivendo un negozio di prova).
 *
 * Le mappe vere non hanno il civico 10 di Via Roma a Piacenza, ma l'hanno nelle Via Roma della
 * provincia (Calendasco, Podenzano): alla domanda col numero rispondono con quelle, che il controllo
 * del comune scarta giustamente. Alla domanda senza numero rispondono con la via di Piacenza.
 * Qui il finto Nominatim fa lo stesso: decide solo `lib/geocodifica.ts`, che deve riprovare con la
 * sola via e dire che la posizione è quella della via (`soloLaVia`).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/env', () => ({ env: { appUrl: () => 'https://esempio.test' } }));
vi.mock('@/lib/logger', () => ({ logger: { warn: () => undefined, error: () => undefined, info: () => undefined } }));

import { cercaUnIndirizzo, coordinateDiUnIndirizzo, viaSenzaCivico } from '@/lib/geocodifica';

const MAPPA_DEL_NEGOZIO = { ancheSoloLaVia: true };

type Risultato = { lat: string; lon: string; address: Record<string, string> };
const ROMA_10_CALENDASCO: Risultato = {
  lat: '45.0864', lon: '9.5974',
  address: { house_number: '10', road: 'Via Roma', village: 'Calendasco', county: 'Piacenza', postcode: '29010' },
};
const ROMA_10_PODENZANO: Risultato = {
  lat: '44.9583', lon: '9.6815',
  address: { house_number: '10', road: 'Via Roma', village: 'Podenzano', county: 'Piacenza', postcode: '29027' },
};
const ROMA_PIACENZA: Risultato = {
  lat: '45.0489', lon: '9.7031',
  address: { road: 'Via Roma', suburb: 'Baia del Re', city: 'Piacenza', county: 'Piacenza', postcode: '29122' },
};
const CAVOUR_5_PIACENZA: Risultato = {
  lat: '45.0520', lon: '9.6930',
  address: { house_number: '5', road: 'Via Cavour', city: 'Piacenza', postcode: '29121' },
};

let chiamate: URLSearchParams[] = [];

function nominatimFinto(input: unknown): Response {
  const p = new URL(String(input)).searchParams;
  chiamate.push(p);
  const strada = (p.get('street') ?? p.get('q') ?? '').toLowerCase();
  const citta = (p.get('city') ?? '').toLowerCase();
  let risultati: Risultato[] = [];
  if (citta === 'milano') risultati = [];
  else if (strada.startsWith('via roma 10')) risultati = [ROMA_10_CALENDASCO, ROMA_10_PODENZANO];
  else if (strada.startsWith('via roma')) risultati = [ROMA_PIACENZA, ROMA_10_PODENZANO];
  else if (strada.startsWith('via cavour 5')) risultati = [CAVOUR_5_PIACENZA];
  return new Response(JSON.stringify(risultati), { status: 200 });
}

beforeEach(() => {
  chiamate = [];
  vi.stubGlobal('fetch', vi.fn(async (u: unknown) => nominatimFinto(u)));
});

describe('la via col civico che le mappe non conoscono', () => {
  it('«Via Roma 10, Piacenza» trova la Via Roma di Piacenza, e dice che è la sola via', async () => {
    const esito = await cercaUnIndirizzo('Via Roma 10, Piacenza, Italia', MAPPA_DEL_NEGOZIO);
    expect(esito).toMatchObject({ esito: 'trovato', lat: 45.0489, lng: 9.7031, soloLaVia: true });
    // Due domande, come prima della correzione: col numero nel riquadro, poi la sola via nel riquadro.
    expect(chiamate).toHaveLength(2);
    expect(chiamate[1].get('street')).toBe('Via Roma');
    expect(chiamate[1].get('bounded')).toBe('1');
  });

  it('anche con CAP e virgola prima del numero', async () => {
    const esito = await cercaUnIndirizzo('Via Roma, 10, 29121 Piacenza, Italia', MAPPA_DEL_NEGOZIO);
    expect(esito).toMatchObject({ esito: 'trovato', lat: 45.0489, soloLaVia: true });
  });

  it('non finisce mai nella Via Roma 10 di un altro paese', async () => {
    const esito = await cercaUnIndirizzo('Via Roma 10, Piacenza, Italia', MAPPA_DEL_NEGOZIO);
    expect(esito.esito === 'trovato' && esito.lat).not.toBe(45.0864);
    expect(esito.esito === 'trovato' && esito.lat).not.toBe(44.9583);
  });

  it('la via senza numero si trova come prima, senza «soloLaVia»', async () => {
    const esito = await cercaUnIndirizzo('Via Roma, Piacenza, Italia');
    expect(esito).toEqual(expect.objectContaining({ esito: 'trovato', lat: 45.0489 }));
    expect(esito).not.toHaveProperty('soloLaVia');
    expect(chiamate).toHaveLength(1);
  });

  it('il civico che le mappe conoscono resta esatto, senza «soloLaVia»', async () => {
    const esito = await cercaUnIndirizzo('Via Cavour 5, Piacenza, Italia');
    expect(esito).toEqual(expect.objectContaining({ esito: 'trovato', lat: 45.052 }));
    expect(esito).not.toHaveProperty('soloLaVia');
  });

  it('una città fuori dalle mappe resta «nessuno»', async () => {
    expect(await cercaUnIndirizzo('Via Roma 10, Milano, Italia', MAPPA_DEL_NEGOZIO)).toEqual({ esito: 'nessuno' });
    // La sola via fuori dal riquadro non si chiede: col numero nel riquadro, sola via nel riquadro, col numero fuori.
    expect(chiamate).toHaveLength(3);
  });

  it('senza città il ripiego tiene il CAP scritto', async () => {
    await cercaUnIndirizzo('Via Roma 10, 29121', MAPPA_DEL_NEGOZIO);
    expect(chiamate[1].get('q')).toBe('Via Roma, 29121');
  });
});

describe('la cassa e la rubrica non ripiegano sulla via', () => {
  // Collaudo del 3/12: lì la posizione decide la zona dei 5 km e viene salvata; «nessuno» fa partire
  // la campanella per misurare a mano. Un punto a metà della via la spegnerebbe.
  it('senza richiesta «Via Roma 10, Piacenza» resta «nessuno», con le due domande di prima', async () => {
    expect(await cercaUnIndirizzo('Via Roma 10, Piacenza, Italia')).toEqual({ esito: 'nessuno' });
    expect(chiamate.map((p) => p.get('street'))).toEqual(['Via Roma 10', 'Via Roma 10']);
  });

  it('coordinateDiUnIndirizzo non ripiega', async () => {
    expect(await coordinateDiUnIndirizzo({ address: 'Via Roma 10', zip: '29121', city: 'Piacenza' })).toBeNull();
  });
});

describe('viaSenzaCivico', () => {
  it.each([
    ['Via Roma 10', 'Via Roma'],
    ['Via Roma, 10', 'Via Roma'],
    ['Via Roma 10/B', 'Via Roma'],
    ['Via Roma 10 bis', 'Via Roma'],
    ['Via Roma 10, int. 3', 'Via Roma'],
    ['Via Roma 10-12', 'Via Roma'],
    ['Via Roma 10 - 12', 'Via Roma'],
    ['Via Roma n. 10', 'Via Roma'],
    ['Via 4 Novembre 12', 'Via 4 Novembre'],
    ['Corso Vittorio Emanuele II 10', 'Corso Vittorio Emanuele II'],
  ])('%s → %s', (via, attesa) => {
    expect(viaSenzaCivico(via)).toBe(attesa);
  });

  it.each(['Via Roma', 'Via 4 Novembre', 'Viale 24 Maggio', '10', 'Strada Statale 45', 'Strada Provinciale 10', 'SS 45', 'SP 10'])('%s → nessun numero da togliere', (via) => {
    expect(viaSenzaCivico(via)).toBeNull();
  });
});
