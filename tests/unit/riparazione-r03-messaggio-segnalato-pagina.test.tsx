/**
 * @vitest-environment jsdom
 *
 * Nel pannello delle segnalazioni un messaggio della chat segnalato era solo un codice: lo staff
 * decideva senza leggerlo. Adesso la scheda mostra il testo, letto dalla rotta delle segnalazioni
 * (solo amministratori, solo il messaggio segnalato), e dice quando il messaggio non c'è più.
 */
import { afterEach, describe, it, expect, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const SEGNALAZIONE = '00000000-0000-4000-8000-0000000000e1';
const MESSAGGIO = '00000000-0000-4000-8000-0000000000e2';
const TESTO = 'Se non mi rimborsi vengo in negozio e te la faccio pagare.';
const RIGA = {
  id: SEGNALAZIONE, tipo: 'messaggio', oggetto_id: MESSAGGIO,
  motivo: 'odio_o_molestie', dettaglio: null, email_contatto: null, segnalante_id: 'venditore-1',
  stato: 'ricevuta', esito_motivato: null, deciso_at: null, created_at: '2026-12-10T19:00:00Z',
};

function catena(risultato: unknown) {
  const c: Record<string, unknown> = {};
  for (const m of ['select', 'order', 'limit', 'in', 'eq']) c[m] = () => c;
  c.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(risultato).then(ok, ko);
  return c;
}

vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: 'admin-1' } } }) },
    from: () => ({ select: () => catena({ data: [RIGA], error: null }) }),
  },
}));
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('next/link', () => ({
  default: ({ children, href }: { children: unknown; href: string }) => createElement('a', { href }, children as never),
}));

import Pagina from '@/app/admin/segnalazioni/page';

let root: Root | null = null;
let box: HTMLElement | null = null;

async function monta(rispostaRotta: () => Response) {
  const chiamate: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (u: string) => {
    chiamate.push(String(u));
    return rispostaRotta();
  }));
  box = document.createElement('div');
  document.body.appendChild(box);
  root = createRoot(box);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => { root!.render(createElement(QueryClientProvider, { client: qc }, createElement(Pagina))); });
  return chiamate;
}

afterEach(() => {
  if (root) act(() => root!.unmount());
  box?.remove();
  root = null;
  box = null;
  vi.unstubAllGlobals();
});

describe('il messaggio segnalato si legge nel pannello', () => {
  it('la scheda mostra il testo del messaggio, chiesto alla rotta per questa segnalazione', async () => {
    const chiamate = await monta(() => new Response(
      JSON.stringify({ messaggio: { testo: TESTO, scritto: '2026-12-10T18:00:00Z' } }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ));
    await vi.waitFor(() => {
      expect(box!.textContent, 'il testo del messaggio non c’è').toContain(TESTO);
    }, { timeout: 5000 });
    expect(chiamate).toContain(`/api/segnalazioni?segnalazione=${SEGNALAZIONE}`);
    const p = [...box!.querySelectorAll('p')].find((x) => x.textContent?.includes(TESTO))!;
    expect(p.className).toMatch(/break-words|overflow-wrap:anywhere/);
  });

  it('se il messaggio non c’è più, la scheda lo dice', async () => {
    await monta(() => new Response(JSON.stringify({ messaggio: null }), { status: 200, headers: { 'content-type': 'application/json' } }));
    await vi.waitFor(() => {
      expect(box!.textContent, 'la scheda non dice che il messaggio non c’è più').toContain('Il messaggio non c');
    }, { timeout: 5000 });
  });
});
