/**
 * @vitest-environment jsdom
 *
 * Ondata 3 (03/12/2026) — Dal pannello, «Accolta» su una recensione la nasconde (passa dalla rotta
 * accogli PRIMA di registrare la decisione), e una recensione nascosta si può rimettere visibile.
 * Prima l'opzione «Accolta» era spenta per le recensioni e la decisione si fermava con «non c'è
 * ancora un modo di toglierlo da qui».
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const RIGA = {
  id: '00000000-0000-4000-8000-000000000042', tipo: 'recensione', oggetto_id: '00000000-0000-4000-8000-0000000000bb',
  motivo: 'falsa', dettaglio: 'mai comprato', email_contatto: 'maria@example.it', segnalante_id: null,
  stato: 'ricevuta', esito_motivato: null, deciso_at: null, created_at: '2026-11-01T10:00:00Z',
};
const aggiornamenti: unknown[] = [];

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
      update: (v: unknown) => { aggiornamenti.push(v); return catena({ data: [{ id: RIGA.id }], error: null }); },
    }),
  },
}));
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('next/link', () => ({
  default: ({ children, href }: { children: unknown; href: string }) => createElement('a', { href }, children as never),
}));

import Pagina from '@/app/admin/segnalazioni/page';

const flush = async () => { for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve(); }); };
let chiamate: Array<{ url: string; method?: string; body?: string }> = [];

async function apri(nascosta: boolean) {
  chiamate = [];
  globalThis.fetch = (async (url: unknown, init?: { method?: string; body?: string }) => {
    chiamate.push({ url: String(url), method: init?.method, body: init?.body });
    if (String(url).includes('?recensione=')) {
      return new Response(JSON.stringify({
        recensione: { di: 'prodotto', link: '/product/p1', voto: 1, testo: 'falsa', scritta: '2026-11-01T10:00:00Z', nascosta },
      }), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as unknown as typeof fetch;
  const box = document.createElement('div');
  document.body.appendChild(box);
  const root = createRoot(box);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  await act(async () => { root.render(createElement(QueryClientProvider, { client: qc }, createElement(Pagina))); });
  await flush();
  await vi.waitFor(() => { if (!box.querySelector('li select')) throw new Error('scheda non ancora disegnata'); }, { timeout: 5000 });
  return box;
}

describe('ondata 3 · la recensione segnalata dal pannello', () => {
  beforeEach(() => { aggiornamenti.length = 0; });

  it('«Accolta» nasconde la recensione prima di registrare la decisione', async () => {
    const box = await apri(false);
    const select = box.querySelector('li select') as HTMLSelectElement;
    const accolta = select.querySelector('option[value="accolta"]') as HTMLOptionElement;
    expect(accolta.disabled).toBe(false);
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
    await vi.waitFor(() => { if (!aggiornamenti.length) throw new Error('decisione non ancora registrata'); }, { timeout: 5000 }).catch(() => {});
    const accogli = chiamate.find((c) => c.url.includes('/api/admin/segnalazioni/accogli'));
    expect(accogli?.method).toBe('POST');
    expect(JSON.parse(accogli!.body!)).toMatchObject({ id: RIGA.id });
    expect(aggiornamenti).toEqual([expect.objectContaining({ stato: 'accolta' })]);
  });

  it('una recensione nascosta si rimette visibile dal pannello', async () => {
    // R11 — «Rimetti visibile» avvisa l'autore: prima chiede conferma.
    const conferma = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const box = await apri(true);
    await vi.waitFor(() => { if (!box.querySelector('[data-recensione-nascosta] button')) throw new Error('tasto non ancora disegnato'); }, { timeout: 5000 });
    const tasto = box.querySelector('[data-recensione-nascosta] button') as HTMLButtonElement;
    expect(tasto.textContent).toMatch(/Rimetti visibile/);
    await act(async () => { tasto.click(); });
    await flush();
    const rimetti = chiamate.find((c) => c.url.includes('/api/admin/segnalazioni/accogli'));
    expect(JSON.parse(rimetti!.body!)).toEqual({ id: RIGA.id, azione: 'rimetti' });
    expect(conferma).toHaveBeenCalledTimes(1);
    conferma.mockRestore();
  });
});
