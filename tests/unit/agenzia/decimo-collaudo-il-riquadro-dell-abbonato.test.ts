/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { monta, testoVisibile } from '@/tests/unit/aiuti/monta-componente';
import { accendi, clicca } from '@/tests/unit/aiuti/schermo';
import { FRASI, MOTIVI, type StatoPerIlNegozio } from '@/lib/agenzia/sito-dal-pulsante-pagina';

/**
 * DECIMO COLLAUDO DEL PULSANTE «GENERA IL MIO SITO» — IL RIQUADRO VERO, DOPO LA PRESSIONE (11/12/2026).
 *
 * Riquadro vero (components/seller/GeneraIlSito.tsx), react-query vero, la rete finta. Rosse su ebc424e:
 *  · B m-1: l'abbonato preme, il servizio che scrive i siti non risponde. L'avviso diceva «Questa volta non conta nel
 *    tuo mese», e un tetto al mese l'abbonato non ce l'ha. Adesso dice che non conta, nemmeno fra le 3 di oggi.
 *  · B M-2: la pressione con l'abbonamento che non si legge. L'avviso dice il vero, «Non riesco a leggere il tuo
 *    abbonamento adesso», e non un generico «non riesco a generare il sito».
 */

const abbonato: StatoPerIlNegozio = {
  acceso: true, puoGenerare: true, perche: null, stato: 'nessuno', online: false, indirizzo: null, onlineDal: null,
  motivo: null, abbonato: true, pagine: 7, conto: { usati: 12, tetto: null, rimasti: null, oggiCePosto: true, provatiOggi: 0, tettoOggi: 3 },
};

async function lascia(volte = 40) {
  for (let i = 0; i < volte; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}
async function preme(stato: StatoPerIlNegozio, risposta: { status: number; messaggio: string }) {
  // La lettura dà sempre lo stesso stato: l'avviso della pressione resta (non lo copre un motivo riletto).
  vi.stubGlobal('fetch', async (_u: string, init?: RequestInit) =>
    (init?.method ?? 'GET') === 'POST'
      ? new Response(JSON.stringify({ ok: false, error: { message: risposta.messaggio } }), { status: risposta.status })
      : new Response(JSON.stringify({ ok: true, data: stato }), { status: 200 }));
  const mod = await monta('components/seller/GeneraIlSito.tsx', { veri: ['@tanstack/react-query'] });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
  const schermo = accendi(() => createElement(QueryClientProvider, { client: qc }, createElement(mod.default as never, {})));
  await lascia();
  const bottone = Array.from(schermo.radice.querySelectorAll('button')).find((b) => testoVisibile(b) === 'Genera il mio sito');
  expect(bottone, testoVisibile(schermo.radice)).toBeDefined();
  await act(async () => { clicca(bottone!); });
  await lascia();
  const avviso = Array.from(schermo.radice.querySelectorAll('[role="alert"]')).map((x) => testoVisibile(x as HTMLElement)).join(' | ');
  schermo.smonta();
  return avviso;
}

afterEach(() => { document.body.innerHTML = ''; vi.unstubAllGlobals(); });

describe('decimo collaudo — l’avviso dopo la pressione, per l’abbonato', () => {
  it('B m-1: il servizio che scrive i siti non risponde: l’avviso non parla del «tuo mese»', async () => {
    const avviso = await preme(abbonato, { status: 503, messaggio: MOTIVI.nonPartito });
    expect(avviso).not.toMatch(/nel tuo mese/);
    expect(avviso).toContain('Il sito non è partito');
    expect(avviso).toContain('Questa volta non conta, nemmeno fra le 3 volte di oggi.');
  }, 60_000);
  it('controprova: al negozio gratis lo stesso avviso dice ancora il suo mese', async () => {
    const avviso = await preme({ ...abbonato, abbonato: false, pagine: 5, conto: { usati: 1, tetto: 10, rimasti: 9, oggiCePosto: true, provatiOggi: 0, tettoOggi: 3 } }, { status: 503, messaggio: MOTIVI.nonPartito });
    expect(avviso).toBe(MOTIVI.nonPartito);
  }, 60_000);
  it('B M-2: l’abbonamento non si legge: l’avviso lo dice così com’è', async () => {
    const avviso = await preme(abbonato, { status: 503, messaggio: FRASI.abbonamentoNonLetto });
    expect(avviso).toBe('Non riesco a leggere il tuo abbonamento adesso: riprova fra poco.');
  }, 60_000);
});
