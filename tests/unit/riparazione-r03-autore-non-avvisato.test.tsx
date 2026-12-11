/**
 * @vitest-environment jsdom
 *
 * R03 — Se l'avviso all'autore della recensione nascosta non parte, la pagina dello staff lo dice
 * (la rotta risponde 200 con `autoreAvvisato: false`: prima la pagina mostrava solo «Decisione registrata»).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const RIGA = {
  id: '00000000-0000-4000-8000-000000000042', tipo: 'recensione', oggetto_id: '00000000-0000-4000-8000-0000000000bb',
  motivo: 'falsa', dettaglio: 'mai comprato', email_contatto: null, segnalante_id: null,
  stato: 'ricevuta', esito_motivato: null, deciso_at: null, created_at: '2026-11-01T10:00:00Z',
};
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

function catena(risultato: unknown) {
  const c: Record<string, unknown> = {};
  for (const m of ['select', 'order', 'limit', 'in', 'eq']) c[m] = () => c;
  c.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(risultato).then(ok, ko);
  return c;
}
vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: 'admin-1' } } }) },
    from: () => ({
      select: () => catena({ data: [RIGA], error: null }),
      update: () => catena({ data: [{ id: RIGA.id }], error: null }),
    }),
  },
}));
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k }));
vi.mock('sonner', () => ({ toast }));
vi.mock('next/link', () => ({
  default: ({ children, href }: { children: unknown; href: string }) => createElement('a', { href }, children as never),
}));

import Pagina from '@/app/admin/segnalazioni/page';

const flush = async () => { for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve(); }); };

async function accogliConCorpo(corpoAccogli: Record<string, unknown>) {
  globalThis.fetch = (async (url: unknown) => {
    if (String(url).includes('?recensione=')) {
      return new Response(JSON.stringify({ recensione: { di: 'prodotto', link: '/product/p1', voto: 1, testo: 'falsa', scritta: null, nascosta: false } }), { status: 200 });
    }
    if (String(url).includes('/api/admin/segnalazioni/accogli')) return new Response(JSON.stringify(corpoAccogli), { status: 200 });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as unknown as typeof fetch;
  const box = document.createElement('div');
  document.body.appendChild(box);
  const root = createRoot(box);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  await act(async () => { root.render(createElement(QueryClientProvider, { client: qc }, createElement(Pagina))); });
  await flush();
  await vi.waitFor(() => { if (!box.querySelector('li select')) throw new Error('scheda non ancora disegnata'); }, { timeout: 5000 });
  const select = box.querySelector('li select') as HTMLSelectElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, 'accolta');
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const area = box.querySelector('li textarea') as HTMLTextAreaElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, 'Recensione scritta da chi non ha mai comprato il prodotto.');
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const form = box.querySelector('li form') as HTMLFormElement;
  await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  await flush();
  await vi.waitFor(() => { if (!toast.success.mock.calls.length) throw new Error('decisione non ancora registrata'); }, { timeout: 5000 });
}

describe('R03 · l\'autore non avvisato si vede', () => {
  beforeEach(() => { toast.success.mockClear(); toast.error.mockClear(); });

  it('autoreAvvisato false: un errore dice che la recensione è nascosta ma l\'autore no è stato avvisato', async () => {
    await accogliConCorpo({ ok: true, nascosta: true, autoreAvvisato: false });
    const messaggi = toast.error.mock.calls.map((c) => String(c[0]));
    expect(messaggi.some((m) => /nascosta/.test(m) && /autore non è stato avvisato/.test(m))).toBe(true);
  });

  it('autoreAvvisato true: nessun errore', async () => {
    await accogliConCorpo({ ok: true, nascosta: true, autoreAvvisato: true });
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('recensione senza autore (autoreAvvisato null): nessun errore', async () => {
    await accogliConCorpo({ ok: true, nascosta: true, autoreAvvisato: null });
    expect(toast.error).not.toHaveBeenCalled();
  });
});
