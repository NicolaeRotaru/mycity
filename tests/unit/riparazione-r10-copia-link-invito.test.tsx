/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * R10-009 — «Copia link invito»: se il telefono rifiuta la copia (permesso negato, pagina non sicura)
 * la pagina deve dirlo e lasciare il link da copiare a mano. Prima la promessa falliva in silenzio.
 * La pagina vera si monta con i moduli esterni finti.
 */
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/lib/funzioni-al-lancio', async (originale) => ({
  ...(await originale<Record<string, unknown>>()),
  INVITI_E_PUNTI_ACCESI: true,
  CLASSIFICA_INVITI_ACCESA: false,
}));
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k }));
vi.mock('@/lib/analytics/events', () => ({ trackReferralSent: async () => undefined }));
vi.mock('next/link', async () => {
  const { createElement: ce } = await import('react');
  return { default: ({ href, children, ...r }: Record<string, unknown>) => ce('a', { href: String(href), ...r }, children as never) };
});
vi.mock('@/lib/supabase/client', () => {
  const catena = (finale: () => unknown) => {
    const c: Record<string, unknown> = {};
    for (const m of ['select', 'eq']) c[m] = () => c;
    c.single = async () => finale();
    c.then = (ok: (r: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(finale()).then(ok, ko);
    return c;
  };
  return {
    supabase: {
      auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) },
      from: (tavola: string) => (tavola === 'profiles'
        ? catena(() => ({ data: { referral_code: 'ABC123', full_name: 'Giulia' }, error: null }))
        : catena(() => ({ data: [], error: null }))),
    },
  };
});

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let div: HTMLDivElement;
let root: Root;
afterEach(() => {
  act(() => root.unmount());
  div.remove();
  toast.success.mockClear();
  toast.error.mockClear();
  vi.unstubAllGlobals();
});

async function apriEPremi(scrivi: (t: string) => Promise<void>) {
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: scrivi } });
  const { default: Pagina } = await import('@/app/profile/referral/page');
  div = document.createElement('div');
  document.body.appendChild(div);
  root = createRoot(div);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => { root.render(createElement(QueryClientProvider, { client }, createElement(Pagina))); });
  for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  const bottone = Array.from(div.querySelectorAll('button')).find((b) => /Copia link invito/.test(b.textContent ?? ''));
  expect(bottone, 'il pulsante «Copia link invito» non c\'è').toBeTruthy();
  await act(async () => { bottone!.click(); });
  for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

describe('R10-009 — copiare il link di invito', () => {
  it('se la copia è rifiutata: messaggio a video e link da copiare a mano', async () => {
    await apriEPremi(async () => { throw new Error('NotAllowedError'); });
    expect(toast.success).not.toHaveBeenCalled();
    const avviso = div.querySelector('[role="alert"]');
    expect(avviso, 'nessun messaggio a video').toBeTruthy();
    expect(avviso!.textContent).toMatch(/copi/i);
    const campo = div.querySelector('input[readonly]') as HTMLInputElement | null;
    expect(campo, 'il link non è mostrato selezionabile').toBeTruthy();
    expect(campo!.value).toMatch(/\/sign-up\?ref=ABC123$/);
    expect(div.textContent).not.toContain('Copiato!');
  });

  it('se la copia riesce: «Link copiato» come prima, nessun avviso', async () => {
    const scritti: string[] = [];
    await apriEPremi(async (t) => { scritti.push(t); });
    expect(scritti[0]).toMatch(/\/sign-up\?ref=ABC123$/);
    expect(toast.success).toHaveBeenCalledWith('Link copiato!');
    expect(div.querySelector('[role="alert"]')).toBeNull();
    expect(div.textContent).toContain('Copiato!');
  });
});
