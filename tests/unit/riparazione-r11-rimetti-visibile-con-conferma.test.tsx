/**
 * @vitest-environment jsdom
 *
 * R11 — «Rimetti visibile» chiede conferma, e dopo la scheda dice lo stato nuovo.
 *
 * Prima il bottone (un link di 84x16 px, a pochi pixel da «apri il prodotto») partiva al primo
 * tocco e avvisava subito l'autore; dopo, la pagina rileggeva solo la recensione: la scheda
 * continuava a dire «Accolta» e la tendina restava su «Accolta: la recensione viene nascosta».
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const RIGA = {
  id: '00000000-0000-4000-8000-000000000042', tipo: 'recensione', oggetto_id: '00000000-0000-4000-8000-0000000000bb',
  motivo: 'ingannevole', dettaglio: 'mai comprato', email_contatto: 'maria@example.it', segnalante_id: null,
  stato: 'accolta', esito_motivato: 'Recensione scritta da chi non ha mai comprato.', deciso_at: '2026-12-05T09:00:00Z',
  created_at: '2026-12-04T10:00:00Z',
};
const stato = vi.hoisted(() => ({ riga: {} as Record<string, unknown>, nascosta: true, letture: 0 }));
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
      update: () => catena(() => ({ data: [{ id: RIGA.id }], error: null })),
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
let rimetti: Array<Record<string, unknown>> = [];
let rispostaRimetti: Record<string, unknown> = {};

async function apri() {
  rimetti = [];
  globalThis.fetch = (async (url: unknown, init?: { method?: string; body?: string }) => {
    const u = String(url);
    if (u.includes('?recensione=')) {
      return new Response(JSON.stringify({
        recensione: { di: 'prodotto', link: '/product/p1', voto: 1, testo: 'falsa', scritta: '2026-12-01T10:00:00Z', nascosta: stato.nascosta },
      }), { status: 200 });
    }
    if (u.includes('/api/admin/segnalazioni/accogli')) {
      rimetti.push(JSON.parse(init?.body ?? '{}'));
      // La rotta rimette visibile la recensione e riporta la segnalazione accolta «in esame».
      stato.nascosta = false;
      stato.riga = { ...stato.riga, stato: 'in_esame', deciso_at: null };
      return new Response(JSON.stringify(rispostaRimetti), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as unknown as typeof fetch;
  const box = document.createElement('div');
  document.body.appendChild(box);
  const root = createRoot(box);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  await act(async () => { root.render(createElement(QueryClientProvider, { client: qc }, createElement(Pagina))); });
  await flush();
  await vi.waitFor(() => { if (!box.querySelector('[data-recensione-nascosta] button')) throw new Error('tasto non ancora disegnato'); }, { timeout: 5000 });
  return box;
}

const tasto = (box: HTMLElement) => box.querySelector('[data-recensione-nascosta] button') as HTMLButtonElement;

beforeEach(() => {
  document.body.innerHTML = '';
  stato.riga = { ...RIGA };
  stato.nascosta = true;
  stato.letture = 0;
  rispostaRimetti = { ok: true, recensione: RIGA.oggetto_id, nascosta: false, autoreAvvisato: true, segnalazioniRiaperte: true };
  toast.success.mockClear();
  toast.error.mockClear();
});
afterEach(() => { vi.restoreAllMocks(); });

describe('R11 · «Rimetti visibile» chiede conferma', () => {
  it('senza conferma non parte niente (e l autore non viene avvisato)', async () => {
    const conferma = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const box = await apri();
    await act(async () => { tasto(box).click(); });
    await flush();
    expect(conferma).toHaveBeenCalledTimes(1);
    expect(String(conferma.mock.calls[0][0])).toMatch(/avviso l'autore/);
    expect(rimetti).toEqual([]);
  });

  it('con la conferma parte «rimetti» una volta', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const box = await apri();
    await act(async () => { tasto(box).click(); });
    await flush();
    expect(rimetti).toEqual([{ id: RIGA.id, azione: 'rimetti' }]);
  });
});

describe('R11 · dopo «Rimetti visibile» la scheda dice lo stato nuovo', () => {
  it('la pagina rilegge le segnalazioni: la scheda non dice più «Accolta» e la tendina è su «In esame»', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const box = await apri();
    expect(box.querySelector('li')!.textContent).toMatch(/Accolta · ricevuta il/);
    const lettePrima = stato.letture;
    await act(async () => { tasto(box).click(); });
    await flush();
    await vi.waitFor(() => { if (stato.letture <= lettePrima) throw new Error('segnalazioni non rilette'); }, { timeout: 5000 });
    await vi.waitFor(() => { if (!/In esame · ricevuta il/.test(box.querySelector('li')!.textContent ?? '')) throw new Error('scheda non aggiornata'); }, { timeout: 5000 });
    expect((box.querySelector('li select') as HTMLSelectElement).value).toBe('in_esame');
    expect(box.querySelector('[data-recensione-nascosta]')).toBeNull();
  });

  it('se la segnalazione non è tornata «in esame», la pagina lo dice', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    rispostaRimetti = { ...rispostaRimetti, segnalazioniRiaperte: false };
    const box = await apri();
    await act(async () => { tasto(box).click(); });
    await flush();
    await vi.waitFor(() => { if (!toast.success.mock.calls.length) throw new Error('rimetti non finito'); }, { timeout: 5000 });
    expect(toast.error.mock.calls.map((c) => String(c[0])).some((m) => /ancora «Accolta»/.test(m))).toBe(true);
  });
});

describe('R11 · «Rimetti visibile» è un bottone vero, staccato dal link', () => {
  it('non sta nella riga del link «apri il prodotto» ed è alto almeno 24 px', async () => {
    const box = await apri();
    const b = tasto(box);
    const link = box.querySelector('[data-recensione-segnalata] a[href="/product/p1"]') as HTMLAnchorElement;
    expect(link).toBeTruthy();
    // Non nello stesso paragrafo del link, né in quello del testo «Nascosta: …».
    expect(b.parentElement!.contains(link)).toBe(false);
    expect(b.parentElement!.tagName).not.toBe('P');
    const alto = /(?:^|\s)min-h-\[(\d+)px\]/.exec(b.className);
    expect(alto && Number(alto[1])).toBeGreaterThanOrEqual(24);
  });
});
