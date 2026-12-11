/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { monta } from './aiuti/monta-componente';
import { accendi } from './aiuti/schermo';

/**
 * Senza sessione la pagina delle notifiche manda all'accesso e ricorda da dove si veniva.
 * Caso (dato → atteso): nessun utente collegato → lo spostamento va a /sign-in con `returnTo=/notifications`,
 * la stessa convenzione delle altre pagine del sito.
 */
const globali = globalThis as Record<string, unknown>;

async function lascia(volte = 20) {
  for (let i = 0; i < volte; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

beforeEach(() => {
  globali.__NAVIGAZIONI__ = [];
  globali.__ASCOLTI_AUTH__ = [];
  globali.__PERCORSO_FINTO__ = '/notifications';
  delete globali.__UTENTE__;
});
afterEach(() => {
  document.body.innerHTML = '';
  for (const k of ['__NAVIGAZIONI__', '__ASCOLTI_AUTH__', '__PERCORSO_FINTO__', '__UTENTE__']) delete globali[k];
});

describe('le notifiche senza sessione', () => {
  it("mandano all'accesso col ritorno a /notifications", async () => {
    const pagina = await monta('app/notifications/page.tsx', { veri: ['@tanstack/react-query'] });
    const Pagina = pagina.default as () => unknown;
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
    const s = accendi(() => createElement(QueryClientProvider, { client: qc }, createElement(Pagina as never)));
    await lascia();
    const dove = (globali.__NAVIGAZIONI__ as { tipo: string; dove: string }[]).map((n) => n.dove);
    expect(dove.length, 'nessun invio all’accesso').toBeGreaterThan(0);
    for (const d of dove) {
      expect(d.startsWith('/sign-in')).toBe(true);
      expect(new URL(d, 'http://x').searchParams.get('returnTo')).toBe('/notifications');
    }
    s.smonta();
  }, 60000);
});
