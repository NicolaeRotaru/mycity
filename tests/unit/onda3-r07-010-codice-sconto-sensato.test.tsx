/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * 28/11/2026 (onda3 R07-010) — UN CODICE SCONTO DEL 150% NON PARTE E NON SI APPLICA.
 *
 * L'amministratore che scriveva «150» invece di «15» salvava senza un messaggio, e la cassa
 * calcolava 30 € di sconto su 20 € di spesa. I paletti veri stanno nel database (migrazione
 * onda3_R07_1, sezione ②, provata da tests/sql/rls/onda3-r07-i-paletti-degli-sconti-e-dei-soldi.test.sql);
 * qui si prova la stessa regola nei due posti del sito:
 *  · il modulo dell'amministrazione (la pagina VERA, montata) non manda un codice al 150%;
 *  · la cassa (`validateCoupon`) non applica un codice storto rimasto da prima.
 */

const scena = vi.hoisted(() => ({
  inseriti: [] as unknown[],
  errori: [] as string[],
  couponLetto: null as Record<string, unknown> | null,
}));

vi.mock('sonner', () => ({
  toast: {
    success: () => undefined,
    error: (m: string) => { scena.errori.push(m); },
  },
}));
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k }));
vi.mock('@/components/ConfirmDialog', () => ({ confirmDialog: async () => true }));
vi.mock('@/lib/supabase/client', () => {
  const catena = (finale: () => unknown) => {
    const c: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'order', 'in']) c[m] = () => c;
    c.maybeSingle = async () => finale();
    c.then = (ok: (r: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(finale()).then(ok, ko);
    return c;
  };
  return {
    supabase: {
      auth: { getUser: async () => ({ data: { user: { id: 'admin-1' } } }) },
      from: () => ({
        ...catena(() => ({ data: [], error: null })),
        insert: (riga: unknown) => {
          scena.inseriti.push(riga);
          return { select: async () => ({ data: [{ id: 'nuovo' }], error: null }) };
        },
      }),
      rpc: async () => ({ data: null, error: null }),
    },
  };
});

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let div: HTMLDivElement;
let root: Root;
beforeEach(() => {
  scena.inseriti = [];
  scena.errori = [];
});
afterEach(() => {
  if (root) act(() => root.unmount());
  div?.remove();
});

async function aspetta() {
  for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

function scrivi(campo: HTMLInputElement, valore: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(campo, valore);
    campo.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function apriIlModulo(): Promise<HTMLFormElement> {
  const { default: Pagina } = await import('@/app/admin/coupons/page');
  div = document.createElement('div');
  document.body.appendChild(div);
  root = createRoot(div);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => { root.render(createElement(QueryClientProvider, { client }, createElement(Pagina))); });
  await aspetta();
  const nuovo = [...div.querySelectorAll('button')].find((b) => /Nuovo coupon/.test(b.textContent ?? ''));
  expect(nuovo, 'manca il pulsante «Nuovo coupon»').toBeTruthy();
  act(() => { nuovo!.click(); });
  const modulo = div.querySelector('form');
  expect(modulo, 'il modulo non si è aperto').toBeTruthy();
  return modulo!;
}

function campo(modulo: HTMLFormElement, etichetta: RegExp): HTMLInputElement {
  const label = [...modulo.querySelectorAll('label')].find((l) => etichetta.test(l.textContent ?? ''));
  const id = label?.getAttribute('for');
  const el = ((id ? document.getElementById(id) : null) ?? label?.querySelector("input")) as HTMLInputElement | null;
  expect(el, `campo ${etichetta} non trovato`).toBeTruthy();
  return el!;
}

async function invia(modulo: HTMLFormElement) {
  await act(async () => { modulo.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  await aspetta();
}

describe('onda3 R07-010 · il modulo dei codici sconto', () => {
  it('un codice al 150% non parte: si dice perché, e nel database non arriva niente', async () => {
    const modulo = await apriIlModulo();
    scrivi(campo(modulo, /^Codice/), 'ESTATE150');
    scrivi(campo(modulo, /^Valore/), '150');
    await invia(modulo);
    expect(scena.inseriti, 'il codice al 150% è stato mandato al database').toEqual([]);
    expect(scena.errori).toContain('Una percentuale va da 1 a 100.');
  });

  it('il campo del valore dice al browser che una percentuale arriva a 100', async () => {
    const modulo = await apriIlModulo();
    expect(campo(modulo, /^Valore/).getAttribute('max')).toBe('100');
  });

  it('un codice al 15% parte', async () => {
    const modulo = await apriIlModulo();
    scrivi(campo(modulo, /^Codice/), 'ESTATE15');
    scrivi(campo(modulo, /^Valore/), '15');
    await invia(modulo);
    expect(scena.errori).toEqual([]);
    expect(scena.inseriti).toHaveLength(1);
    expect(scena.inseriti[0]).toMatchObject({ code: 'ESTATE15', type: 'PERCENT', value: 15 });
  });
});

describe('onda3 R07-010 · la regola del codice e la cassa', () => {
  it('erroreNelCoupon: la regola dei paletti del database', async () => {
    const { erroreNelCoupon } = await import('@/lib/coupons');
    expect(erroreNelCoupon({ type: 'PERCENT', value: 150 })).toMatch(/da 1 a 100/);
    expect(erroreNelCoupon({ type: 'PERCENT', value: 0 })).toMatch(/da 1 a 100/);
    expect(erroreNelCoupon({ type: 'PERCENT', value: '100.00' })).toBeNull();
    expect(erroreNelCoupon({ type: 'FIXED', value: -5 })).toMatch(/più di 0/);
    expect(erroreNelCoupon({ type: 'FIXED', value: 5 })).toBeNull();
    expect(erroreNelCoupon({ type: 'FREE_SHIPPING', value: 0 })).toBeNull();
    expect(erroreNelCoupon({ type: 'PERCENT', value: 10, min_subtotal: -1 })).toMatch(/spesa minima/);
    expect(erroreNelCoupon({ type: 'PERCENT', value: 10, max_uses: 0 })).toMatch(/usi massimi/);
    expect(erroreNelCoupon({ type: 'PERCENT', value: 10, max_uses: null })).toBeNull();
  });

  it('la cassa non applica un vecchio codice al 150%: «Codice non valido»', async () => {
    const { validateCoupon } = await import('@/lib/coupons');
    const coupon = {
      id: 'c1', code: 'VECCHIO150', type: 'PERCENT', value: '150.00', min_subtotal: '0.00', max_uses: null,
      uses_count: 0, first_order_only: false, expires_at: null, active: true, description: null,
    };
    const client = {
      from: () => {
        const c: Record<string, unknown> = {};
        for (const m of ['select', 'eq']) c[m] = () => c;
        c.maybeSingle = async () => ({ data: coupon, error: null });
        return c;
      },
    };
    // Onda 3 (R11-001, cucitura B) — Il client ora ha il tipo vero (Pick<SupabaseClient, 'from'>): il finto ci passa col cast.
    const finto = client as unknown as Parameters<typeof validateCoupon>[3];
    expect(await validateCoupon('VECCHIO150', 20, null, finto)).toEqual({ ok: false, reason: 'Codice non valido' });
    coupon.value = '15.00';
    const buono = await validateCoupon('VECCHIO150', 20, null, finto);
    expect(buono).toMatchObject({ ok: true, discount: 3 });
  });
});
