/**
 * @vitest-environment jsdom
 *
 * R11 — La decisione sulla segnalazione e lo stato vero della recensione dicono la stessa cosa.
 *
 * Caso a: una segnalazione «accolta» (recensione nascosta) passa a «Respinta» o «In esame». Prima
 * la pagina registrava la decisione e mandava «respinta: il contenuto resta online», ma la
 * recensione restava nascosta. Adesso la pagina la rimette visibile PRIMA di registrare.
 * Caso c: la recensione viene nascosta (e l'autore avvisato), poi la scrittura della segnalazione
 * cade. Prima la pagina diceva solo «decisione non registrata»; adesso dice cosa è già successo.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const RIGA = {
  id: '00000000-0000-4000-8000-000000000042', tipo: 'recensione', oggetto_id: '00000000-0000-4000-8000-0000000000bb',
  motivo: 'ingannevole', dettaglio: 'mai comprato', email_contatto: 'maria@example.it', segnalante_id: null,
  stato: 'accolta', esito_motivato: 'Recensione scritta da chi non ha mai comprato.', deciso_at: '2026-12-05T09:00:00Z',
  created_at: '2026-12-04T10:00:00Z',
};
const stato = vi.hoisted(() => ({
  riga: {} as Record<string, unknown>,
  scrittura: { data: [{ id: 'x' }] as unknown[] | null, error: null as unknown },
  passi: [] as string[],
  aggiornamenti: [] as Array<Record<string, unknown>>,
}));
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
      select: () => catena(() => ({ data: [stato.riga], error: null })),
      update: (v: Record<string, unknown>) => {
        stato.aggiornamenti.push(v);
        stato.passi.push(`segnalazione:${String(v.stato)}`);
        return catena(() => stato.scrittura);
      },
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
let accogliRisponde: { status: number; corpo: Record<string, unknown> } = { status: 200, corpo: { ok: true } };
let letture = 0;

async function apri(nascosta: boolean) {
  letture = 0;
  globalThis.fetch = (async (url: unknown, init?: { method?: string; body?: string }) => {
    const u = String(url);
    if (u.includes('?recensione=')) {
      letture += 1;
      return new Response(JSON.stringify({
        recensione: { di: 'prodotto', link: '/product/p1', voto: 1, testo: 'falsa', scritta: '2026-12-01T10:00:00Z', nascosta },
      }), { status: 200 });
    }
    if (u.includes('/api/admin/segnalazioni/accogli')) {
      const corpo = JSON.parse(init?.body ?? '{}') as { azione?: string };
      stato.passi.push(`accogli:${corpo.azione ?? 'togli'}`);
      return new Response(JSON.stringify(accogliRisponde.corpo), { status: accogliRisponde.status });
    }
    if (u === '/api/segnalazioni' && init?.method === 'PATCH') stato.passi.push('esito');
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as unknown as typeof fetch;
  const box = document.createElement('div');
  document.body.appendChild(box);
  const root = createRoot(box);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  await act(async () => { root.render(createElement(QueryClientProvider, { client: qc }, createElement(Pagina))); });
  await flush();
  await vi.waitFor(() => { if (!box.querySelector('[data-recensione-segnalata]')) throw new Error('recensione non ancora letta'); }, { timeout: 5000 });
  return box;
}

async function decidi(box: HTMLElement, decisione: string, motivazione = 'Ha comprato davvero: la recensione è genuina e resta.') {
  const select = box.querySelector('li select') as HTMLSelectElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, decisione);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const area = box.querySelector('li textarea') as HTMLTextAreaElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, motivazione);
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const form = box.querySelector('li form') as HTMLFormElement;
  await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  await flush();
  await vi.waitFor(() => {
    if (!toast.success.mock.calls.length && !toast.error.mock.calls.length) throw new Error('decisione non ancora finita');
  }, { timeout: 5000 });
}

const errori = () => toast.error.mock.calls.map((c) => String(c[0]));

beforeEach(() => {
  document.body.innerHTML = '';
  stato.riga = { ...RIGA };
  stato.scrittura = { data: [{ id: RIGA.id }], error: null };
  stato.passi.length = 0;
  stato.aggiornamenti.length = 0;
  accogliRisponde = { status: 200, corpo: { ok: true, recensione: RIGA.oggetto_id, nascosta: false, autoreAvvisato: true } };
  toast.success.mockClear();
  toast.error.mockClear();
});

describe('R11 · caso a: da «accolta» a «respinta» o «in esame» la recensione torna visibile prima', () => {
  it('«Respinta» su una recensione nascosta: prima «rimetti», poi la decisione, poi l esito', async () => {
    const box = await apri(true);
    await decidi(box, 'respinta');
    expect(stato.passi).toEqual(['accogli:rimetti', 'segnalazione:respinta', 'esito']);
    expect(toast.success).toHaveBeenCalled();
  });

  it('«In esame» su una recensione nascosta: prima «rimetti», poi la decisione', async () => {
    const box = await apri(true);
    await decidi(box, 'in_esame', '');
    expect(stato.passi).toEqual(['accogli:rimetti', 'segnalazione:in_esame']);
  });

  it('se «rimetti» non riesce, la decisione non si registra e l esito non parte', async () => {
    accogliRisponde = { status: 500, corpo: { ok: false, error: { message: 'Non sono riuscito a rimettere visibile la recensione' } } };
    const box = await apri(true);
    await decidi(box, 'respinta');
    expect(stato.passi).toEqual(['accogli:rimetti']);
    expect(errori().some((m) => /rimettere visibile/.test(m) && /Decisione non registrata/.test(m))).toBe(true);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('una recensione già visibile non si «rimette» di nuovo (niente secondo avviso all autore)', async () => {
    const box = await apri(false);
    await decidi(box, 'respinta');
    expect(stato.passi).toEqual(['segnalazione:respinta', 'esito']);
  });

  it('una segnalazione non accolta non rimette visibile la recensione nascosta da un altra', async () => {
    stato.riga = { ...RIGA, stato: 'ricevuta', esito_motivato: null, deciso_at: null };
    const box = await apri(true);
    await decidi(box, 'respinta');
    expect(stato.passi).toEqual(['segnalazione:respinta', 'esito']);
  });
});

describe('R11 · caso c: la recensione è nascosta ma la decisione non si scrive', () => {
  beforeEach(() => {
    stato.riga = { ...RIGA, stato: 'ricevuta', esito_motivato: null, deciso_at: null };
    accogliRisponde = { status: 200, corpo: { ok: true, recensione: RIGA.oggetto_id, nascosta: true, autoreAvvisato: true } };
  });

  it('zero righe aggiornate: la pagina dice che la recensione è nascosta e l autore avvisato', async () => {
    stato.scrittura = { data: [], error: null };
    const box = await apri(false);
    await decidi(box, 'accolta', 'Recensione scritta da chi non ha mai comprato il prodotto.');
    expect(stato.passi).toEqual(['accogli:togli', 'segnalazione:accolta']);
    const m = errori().find((e) => /non è registrata/.test(e));
    expect(m).toMatch(/recensione è nascosta/);
    expect(m).toMatch(/autore è stato avvisato/);
    expect(m).toMatch(/registrala di nuovo/);
    expect(toast.success).not.toHaveBeenCalled();
    // La pagina rilegge la recensione, che adesso si vede «Nascosta».
    await vi.waitFor(() => { if (letture < 2) throw new Error('recensione non riletta'); }, { timeout: 5000 });
  });

  it('scrittura caduta con errore: stesso messaggio, non un errore generico', async () => {
    stato.scrittura = { data: null, error: { message: 'connessione caduta' } };
    const box = await apri(false);
    await decidi(box, 'accolta', 'Recensione scritta da chi non ha mai comprato il prodotto.');
    const m = errori().find((e) => /non è registrata/.test(e));
    expect(m).toMatch(/recensione è nascosta/);
    expect(m).toMatch(/autore è stato avvisato/);
  });

  it('caso a con la scrittura caduta: la pagina dice che la recensione è di nuovo visibile', async () => {
    stato.riga = { ...RIGA };
    accogliRisponde = { status: 200, corpo: { ok: true, recensione: RIGA.oggetto_id, nascosta: false, autoreAvvisato: true } };
    stato.scrittura = { data: [], error: null };
    const box = await apri(true);
    await decidi(box, 'respinta');
    const m = errori().find((e) => /non è registrata/.test(e));
    expect(m).toMatch(/di nuovo visibile/);
    expect(stato.passi).not.toContain('esito');
  });
});
