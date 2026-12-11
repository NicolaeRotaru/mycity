/**
 * @vitest-environment jsdom
 *
 * R03 — Dalla pagina: una segnalazione «accolta» (recensione nascosta) che passa a «Respinta» rimette
 * prima visibile la recensione; e se dopo aver nascosto la decisione non si salva, la pagina dice che la
 * recensione è già nascosta (non solo «decisione non registrata»).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const stato = vi.hoisted(() => ({ riga: {} as Record<string, unknown>, righeAggiornate: 1, ordine: [] as string[], letture: 0 }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

function catena(risultato: () => unknown) {
  const c: Record<string, unknown> = {};
  for (const m of ['select', 'order', 'limit', 'in', 'eq']) c[m] = () => c;
  c.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(risultato()).then(ok, ko);
  return c;
}
vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: 'admin-1' } } }) },
    from: () => ({
      select: () => catena(() => { stato.letture += 1; return { data: [{ ...stato.riga }], error: null }; }),
      update: () => catena(() => {
        stato.ordine.push('decisione');
        return { data: stato.righeAggiornate ? [{ id: stato.riga.id }] : [], error: null };
      }),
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
const MOTIVO = 'Ho verificato: Maria aveva comprato davvero il forno.';
let chiamate: Array<{ url: string; body?: string }> = [];

async function decidi(nuova: 'accolta' | 'respinta') {
  chiamate = [];
  globalThis.fetch = (async (url: unknown, init?: { body?: string }) => {
    chiamate.push({ url: String(url), body: init?.body });
    stato.ordine.push(String(url).includes('/accogli') ? `accogli:${init?.body}` : 'altro');
    if (String(url).includes('?recensione=')) {
      return new Response(JSON.stringify({ recensione: { di: 'prodotto', link: null, voto: 5, testo: 'ottimo forno', scritta: null, nascosta: false } }), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: true, autoreAvvisato: true }), { status: 200 });
  }) as unknown as typeof fetch;
  const box = document.createElement('div');
  document.body.appendChild(box);
  const root = createRoot(box);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  await act(async () => { root.render(createElement(QueryClientProvider, { client: qc }, createElement(Pagina))); });
  await flush();
  await vi.waitFor(() => { if (!box.querySelector('li select')) throw new Error('scheda non ancora disegnata'); }, { timeout: 5000 });
  stato.ordine.length = 0;
  const select = box.querySelector('li select') as HTMLSelectElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, nuova);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const area = box.querySelector('li textarea') as HTMLTextAreaElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, MOTIVO);
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const form = box.querySelector('li form') as HTMLFormElement;
  await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  await flush();
  await vi.waitFor(() => { if (!toast.success.mock.calls.length && !toast.error.mock.calls.length) throw new Error('nessun esito'); }, { timeout: 5000 });
}

/** Sceglie la decisione, scrive la motivazione e invia il modulo della scheda già disegnata. */
async function invia(box: HTMLElement, nuova: 'accolta' | 'respinta') {
  await vi.waitFor(() => { if (!box.querySelector('li select')) throw new Error('scheda non ancora disegnata'); }, { timeout: 5000 });
  const select = box.querySelector('li select') as HTMLSelectElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, nuova);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const area = box.querySelector('li textarea') as HTMLTextAreaElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, MOTIVO);
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const form = box.querySelector('li form') as HTMLFormElement;
  await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  await flush();
}

beforeEach(() => {
  toast.success.mockClear(); toast.error.mockClear();
  stato.righeAggiornate = 1;
  stato.letture = 0;
  stato.riga = {
    id: '00000000-0000-4000-8000-000000000042', tipo: 'recensione', oggetto_id: '00000000-0000-4000-8000-0000000000bb',
    motivo: 'falsa', dettaglio: 'mai comprato', email_contatto: null, segnalante_id: null,
    stato: 'accolta', esito_motivato: MOTIVO, deciso_at: '2026-12-05T10:00:00Z', created_at: '2026-12-01T10:00:00Z',
  };
});

describe('R03 · la decisione e la recensione dicono la stessa cosa', () => {
  it('«accolta» → «Respinta»: prima rimette visibile la recensione, poi registra la decisione', async () => {
    await decidi('respinta');
    const rimetti = chiamate.find((c) => c.url.includes('/api/admin/segnalazioni/accogli'));
    expect(rimetti).toBeTruthy();
    expect(JSON.parse(rimetti!.body!)).toMatchObject({ id: stato.riga.id, azione: 'rimetti' });
    const iRimetti = stato.ordine.findIndex((o) => o.startsWith('accogli:'));
    const iDecisione = stato.ordine.indexOf('decisione');
    expect(iRimetti).toBeGreaterThanOrEqual(0);
    expect(iDecisione).toBeGreaterThan(iRimetti);
  });

  it('dopo aver nascosto, se la decisione non si salva la pagina lo dice', async () => {
    stato.riga = { ...stato.riga, stato: 'ricevuta', esito_motivato: null, deciso_at: null };
    stato.righeAggiornate = 0;
    await decidi('accolta');
    const messaggi = toast.error.mock.calls.map((c) => String(c[0]));
    expect(messaggi.some((m) => /già nascosta/.test(m) && /non è stata registrata/.test(m))).toBe(true);
  });

  it('rimessa visibile e decisione non salvata: la lista si rilegge e il secondo tentativo non rimette di nuovo', async () => {
    const rimetti: string[] = [];
    globalThis.fetch = (async (url: unknown, init?: { body?: string }) => {
      if (String(url).includes('?recensione=')) {
        return new Response(JSON.stringify({ recensione: { di: 'prodotto', link: null, voto: 5, testo: 'ottimo forno', scritta: null, nascosta: false } }), { status: 200 });
      }
      if (String(url).includes('/accogli') && init?.body?.includes('rimetti')) {
        rimetti.push(init.body);
        // La rotta vera, rimettendo visibile la recensione, riporta la segnalazione «accolta» a «in esame».
        stato.riga = { ...stato.riga, stato: 'in_esame', deciso_at: null };
      }
      return new Response(JSON.stringify({ ok: true, autoreAvvisato: true }), { status: 200 });
    }) as unknown as typeof fetch;
    const box = document.createElement('div');
    document.body.appendChild(box);
    const root = createRoot(box);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    await act(async () => { root.render(createElement(QueryClientProvider, { client: qc }, createElement(Pagina))); });
    await flush();

    // Primo tentativo: «rimetti» riesce, il salvataggio della decisione no.
    stato.righeAggiornate = 0;
    await invia(box, 'respinta');
    await vi.waitFor(() => { if (!toast.error.mock.calls.length) throw new Error('nessun esito'); }, { timeout: 5000 });
    expect(toast.error.mock.calls.map((c) => String(c[0])).some((m) => /già tornata visibile/.test(m))).toBe(true);
    expect(rimetti).toHaveLength(1);
    const lettureDopoIlPrimo = stato.letture;
    // Se la lista si rilegge, la scheda torna con lo stato vero («in esame»).
    await vi.waitFor(() => { if (stato.letture <= lettureDopoIlPrimo) throw new Error('lista non riletta'); }, { timeout: 1500 }).catch(() => {});
    await flush();

    // Secondo tentativo: il salvataggio riesce, e la recensione non si «rimette» una seconda volta.
    stato.righeAggiornate = 1;
    toast.success.mockClear(); toast.error.mockClear();
    await invia(box, 'respinta');
    await vi.waitFor(() => { if (!toast.success.mock.calls.length && !toast.error.mock.calls.length) throw new Error('nessun esito'); }, { timeout: 5000 });
    expect(rimetti).toHaveLength(1);
    expect(toast.success).toHaveBeenCalledWith('Decisione registrata');
    await act(async () => { root.unmount(); });
  });
});
