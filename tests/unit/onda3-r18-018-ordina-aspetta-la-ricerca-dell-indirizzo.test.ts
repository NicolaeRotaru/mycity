/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, createElement, useState } from 'react';
import { useZonaDellIndirizzo, ATTESA_ZONA_MS, TETTO_RICERCA_ZONA_MS } from '@/components/checkout/ShippingAddressForm';
import { fuoriZonaDiConsegna } from '@/lib/ordini/zona-di-consegna';
import { accendi } from './aiuti/schermo';

/**
 * 28/11/2026 (onda 3, R18-018) — MENTRE LA CASSA CERCA L'INDIRIZZO SCRITTO A MANO, «ORDINA» ASPETTA.
 *
 * Per mezzo secondo dopo l'ultima lettera, più l'attesa della rete, la ricerca rispondeva «non so»:
 * la cassa non vedeva il fuori zona e «Ordina» restava premibile, e il fuori zona lo diceva il server.
 * Adesso la ricerca dice anche se sta ancora cercando, e la cassa ferma il pulsante con la sua frase
 * (`zonaInRicerca` nelle due liste di app/checkout/page.tsx). Una risposta che non arriva non blocca
 * per sempre: dopo il tetto vale «non so», come prima. Qui la ricerca vera, con la rete finta e
 * l'orologio finto, e il pulsante come lo decide la cassa (fuori zona o ricerca in corso).
 */

const NEGOZIO = { lat: 45.0526, lng: 9.693 };
const PODENZANO = { lat: 44.955, lng: 9.683 };
let risposta: () => Promise<unknown> = async () => PODENZANO;
const reteDiPartenza = globalThis.fetch;

beforeEach(() => {
  risposta = async () => PODENZANO;
  vi.useFakeTimers();
  globalThis.fetch = (async (_u: string, init?: { signal?: AbortSignal }) => {
    const j = await risposta();
    if (init?.signal?.aborted) throw new Error('annullata');
    return { ok: true, status: 200, json: async () => j };
  }) as unknown as typeof fetch;
});

let schermo: ReturnType<typeof accendi> | null = null;
afterEach(() => {
  schermo?.smonta();
  schermo = null;
  vi.useRealTimers();
  globalThis.fetch = reteDiPartenza;
});

type Ind = { address: string; city: string; zip: string; lat: number | null; lng: number | null };
let impostaIndirizzo: (i: Ind) => void = () => undefined;

/** Il pulsante della cassa: spento col fuori zona e, adesso, anche mentre la ricerca gira. */
function Cassa(p: { iniziale: Ind; ritiro?: boolean }) {
  const [ind, setInd] = useState(p.iniziale);
  impostaIndirizzo = setInd;
  const { coordinate, inRicerca } = useZonaDellIndirizzo(ind, p.ritiro);
  const fuori = fuoriZonaDiConsegna({ storeLat: NEGOZIO.lat, storeLng: NEGOZIO.lng, deliveryLat: coordinate?.lat ?? null, deliveryLng: coordinate?.lng ?? null, pickupInStore: p.ritiro });
  return createElement('button', { disabled: fuori || inRicerca }, fuori ? 'FUORI-ZONA' : inRicerca ? 'CERCO' : 'ORDINA');
}

const avanza = async (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const aMano: Ind = { address: 'Via Roma 10', city: 'Podenzano', zip: '29027', lat: null, lng: null };
const pulsante = () => schermo!.radice.querySelector('button') as HTMLButtonElement;

describe('R18-018 · «Ordina» aspetta la ricerca dell indirizzo scritto a mano', () => {
  it('durante l attesa e la rete «Ordina» è spento; poi il fuori zona lo dice la cassa, non il server', async () => {
    let arriva: (v: unknown) => void = () => undefined;
    risposta = () => new Promise((ok) => { arriva = ok; });
    schermo = accendi(Cassa, { iniziale: aMano });
    expect(pulsante().disabled, 'premibile prima che la ricerca parta').toBe(true);
    await avanza(ATTESA_ZONA_MS + 10);
    expect(pulsante().textContent).toBe('CERCO');
    expect(pulsante().disabled, 'premibile mentre la rete risponde').toBe(true);
    await act(async () => { arriva(PODENZANO); });
    expect(pulsante().textContent).toBe('FUORI-ZONA');
  });

  it('indirizzo in zona: appena arriva la risposta «Ordina» si accende', async () => {
    risposta = async () => ({ lat: 45.048, lng: 9.7 });
    schermo = accendi(Cassa, { iniziale: { address: 'Via Cavour 1', city: 'Piacenza', zip: '29121', lat: null, lng: null } });
    await avanza(ATTESA_ZONA_MS + 10);
    expect(pulsante().textContent).toBe('ORDINA');
    expect(pulsante().disabled).toBe(false);
  });

  it('indirizzo che non si trova: «non so», non blocca nessuno (decide il server, come prima)', async () => {
    risposta = async () => ({ lat: null, lng: null });
    schermo = accendi(Cassa, { iniziale: aMano });
    await avanza(ATTESA_ZONA_MS + 10);
    expect(pulsante().disabled).toBe(false);
  });

  it('una rete che non risponde non tiene spento il pulsante per sempre: dopo il tetto vale «non so»', async () => {
    risposta = () => new Promise(() => undefined);
    schermo = accendi(Cassa, { iniziale: aMano });
    await avanza(ATTESA_ZONA_MS + TETTO_RICERCA_ZONA_MS - 100);
    expect(pulsante().disabled).toBe(true);
    await avanza(200);
    expect(pulsante().textContent).toBe('ORDINA');
  });

  it('cambiando indirizzo si torna ad aspettare la ricerca nuova', async () => {
    risposta = async () => ({ lat: 45.048, lng: 9.7 });
    schermo = accendi(Cassa, { iniziale: { address: 'Via Cavour 1', city: 'Piacenza', zip: '29121', lat: null, lng: null } });
    await avanza(ATTESA_ZONA_MS + 10);
    expect(pulsante().disabled).toBe(false);
    await act(async () => impostaIndirizzo(aMano));
    expect(pulsante().textContent).toBe('CERCO');
  });

  it('coordinate già note (indirizzo salvato) o ritiro in negozio: niente attesa', async () => {
    schermo = accendi(Cassa, { iniziale: { ...aMano, lat: 45.048, lng: 9.7 } });
    expect(pulsante().textContent).toBe('ORDINA');
    schermo.smonta();
    schermo = accendi(Cassa, { iniziale: aMano, ritiro: true });
    expect(pulsante().textContent).toBe('ORDINA');
  });

  it('la cassa ferma «Ordina» mentre cerca, con la sua frase', () => {
    const cassa = readFileSync(join(process.cwd(), 'app/checkout/page.tsx'), 'utf8');
    expect(cassa).toMatch(/const ordineBloccato =[^;]*\bzonaInRicerca\b/);
    expect(cassa).toMatch(/zonaInRicerca\s*\?\s*MOTIVO_ZONA_IN_RICERCA/);
  });
});
