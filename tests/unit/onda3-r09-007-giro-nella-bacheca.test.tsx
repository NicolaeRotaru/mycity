/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { giriDellaBacheca, mancaLaColonnaDelCarrello } from '@/lib/rider/giri-della-bacheca';

/**
 * Onda 3 (R09-007) — DUE ORDINI DELLO STESSO CARRELLO SULLA BACHECA SONO UN GIRO SOLO.
 *
 * Maria compra pane dal forno e frutta dal fruttivendolo: due ordini. La bacheca li mostrava come
 * due schede qualunque, ognuna col suo «Accetta» e il suo compenso (3 euro e 1 euro): Gino prendeva
 * il pane, Luca la frutta e faceva lo stesso viaggio per 1 euro. Adesso la vista porta l'impronta
 * del carrello (`carrello`) e la pagina li mostra in una scheda sola, col compenso del giro e un
 * «Accetta» che chiama prendi_ordine (999r prende anche l'altro ordine pronto del carrello).
 *
 * La pagina vera, col react-query vero; il database finto risponde come la vista: con la colonna
 * `carrello` dopo la migrazione, con l'errore 42703 prima.
 */
const PANE = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
const FRUTTA = 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb';
const ALTRO = 'cccccccc-3333-4333-8333-cccccccccccc';
const VERDURA = 'dddddddd-4444-4444-8444-dddddddddddd';
const CARRELLO_MARIA = 'f'.repeat(32);

const mondo = vi.hoisted(() => ({
  conColonna: true,
  conVerduraInPreparazione: false,
  selezioni: [] as string[],
  prese: [] as string[],
}));

vi.mock('sonner', () => ({ toast: { error: () => {}, success: () => {} } }));
vi.mock('next-intl', () => import('./aiuti/finti/next-intl.mjs'));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }) }));
vi.mock('next/link', async () => {
  const { createElement: ce } = await import('react');
  return { default: ({ href, children, ...r }: { href: string; children: unknown }) => ce('a', { href, ...r }, children as never) };
});
vi.mock('@/components/hooks/useProfile', () => ({
  useProfile: () => ({ profile: { full_name: 'Gino Bianchi' }, userEmail: null }),
}));
vi.mock('@/lib/logger', () => ({ logger: { warn: () => {}, error: () => {}, info: () => {}, debug: () => {} } }));
vi.mock('@/lib/analytics/events', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  trackRiderOrderAccepted: () => {},
}));
vi.mock('@/lib/supabase/client', () => {
  const ordine = (id: string, negozio: string, compenso: number, carrello: string | null, stato = 'READY') => ({
    id, seller_id: `n-${negozio}`, store_name: negozio, store_address: 'Via Roma 1', delivery_city: 'Piacenza',
    delivery_zip: '29121', delivery_status: stato, payment_method: 'card', total_price: 24, shipping_cost: 3,
    rider_fee_cents: compenso, delivery_slot: null, articoli: 2, created_at: '2026-11-28T09:00:00Z', carrello,
  });
  const catena = (tavola: string) => {
    let colonne = '';
    const risposta = () => {
      if (tavola === 'ordini_disponibili_rider') {
        mondo.selezioni.push(colonne);
        const chiedeCarrello = /\bcarrello\b/.test(colonne);
        if (chiedeCarrello && !mondo.conColonna) {
          return { data: null, error: { code: '42703', message: 'column ordini_disponibili_rider.carrello does not exist' } };
        }
        const righe = [
          ordine(PANE, 'Pane Quotidiano', 300, CARRELLO_MARIA),
          ordine(ALTRO, 'Bottega di Anna', 300, 'e'.repeat(32)),
          ordine(FRUTTA, 'Frutta Bella', 100, CARRELLO_MARIA),
          ...(mondo.conVerduraInPreparazione ? [ordine(VERDURA, 'Verdure Rosa', 100, CARRELLO_MARIA, 'ACCEPTED')] : []),
        ];
        return {
          data: righe.map((r) => {
            if (chiedeCarrello) return r;
            const { carrello: _c, ...senza } = r;
            return senza;
          }),
          error: null,
        };
      }
      if (tavola === 'profiles') return { data: { rider_is_online: true, rider_zones: [] }, error: null };
      return { data: [], error: null };
    };
    const c: Record<string, unknown> = {};
    for (const m of ['eq', 'in', 'order', 'gte', 'update', 'limit']) c[m] = () => c;
    c.select = (s?: string) => ((colonne = String(s ?? '')), c);
    c.single = async () => risposta();
    c.maybeSingle = async () => risposta();
    c.then = (ok: (x: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(risposta()).then(ok, ko);
    return c;
  };
  return {
    supabase: {
      from: catena,
      rpc: async (_nome: string, argomenti: { p_order_id: string }) => {
        mondo.prese.push(argomenti.p_order_id);
        return { data: { ok: true, id: argomenti.p_order_id, insieme: [FRUTTA] }, error: null };
      },
      auth: { getUser: async () => ({ data: { user: { id: 'gino' } }, error: null }) },
    },
  };
});

const { default: Bacheca } = await import('@/app/rider/page');

let radice: Root | null = null;
let div: HTMLDivElement | null = null;

async function accendi() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
  div = document.createElement('div');
  document.body.appendChild(div);
  radice = createRoot(div);
  await act(async () => {
    radice!.render(createElement(QueryClientProvider, { client: qc }, createElement(Bacheca as never)));
  });
  for (let i = 0; i < 4; i++) await act(async () => { await vi.advanceTimersByTimeAsync(250); });
  return div;
}

/** La scheda che porta il numero corto dell'ordine. */
function schedaDi(d: HTMLElement, id: string): HTMLElement | null {
  const numero = `#${id.slice(0, 6).toUpperCase()}`;
  return ([...d.querySelectorAll('span')].find((s) => s.textContent === numero)?.closest('div.rounded-xl') as HTMLElement) ?? null;
}
const pulsanti = (el: HTMLElement) => [...el.querySelectorAll('button')].map((b) => b.textContent?.trim() ?? '');

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-28T10:00:00Z'));
  mondo.conColonna = true;
  mondo.conVerduraInPreparazione = false;
  mondo.selezioni = [];
  mondo.prese = [];
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ incassi: [] }), { status: 200 })));
});

afterEach(async () => {
  await act(async () => { radice?.unmount(); });
  div?.remove();
  radice = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('R09-007 — gli ordini dello stesso carrello sulla bacheca sono un giro solo', () => {
  it('pane e frutta di Maria: una scheda sola, con i due negozi, il compenso del giro e un «Accetta»', async () => {
    const d = await accendi();
    const pane = schedaDi(d, PANE);
    expect(pane, 'la scheda del pane non c’è').toBeTruthy();
    expect(schedaDi(d, FRUTTA), 'il pane e la frutta dello stesso carrello sono due schede separate').toBe(pane);
    expect(pane!.textContent).toContain('Pane Quotidiano');
    expect(pane!.textContent).toContain('Frutta Bella');
    expect(pane!.textContent).toMatch(/Un giro · 2 negozi/);
    // 3 € + 1 €: il compenso del giro, non due compensi separati.
    expect(pane!.textContent?.replace(/\s/g, ' ')).toMatch(/Compenso del giro\s*4,00\s*€/);
    expect(pulsanti(pane!)).toEqual(['Accetta il giro']);
    // L'altro cliente resta una scheda a sé.
    const altro = schedaDi(d, ALTRO);
    expect(altro).toBeTruthy();
    expect(altro).not.toBe(pane);
    expect(pulsanti(altro!)).toEqual(['Accetta']);
  });

  it('«Accetta il giro» prende il primo ordine del carrello: prendi_ordine porta con sé l’altro', async () => {
    const d = await accendi();
    const bottone = [...schedaDi(d, PANE)!.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Accetta il giro');
    await act(async () => { bottone!.click(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    expect(mondo.prese).toEqual([PANE]);
  });

  it('un negozio dello stesso carrello ancora in preparazione: la scheda del giro lo dice', async () => {
    mondo.conVerduraInPreparazione = true;
    const d = await accendi();
    expect(schedaDi(d, PANE)!.textContent).toMatch(/Un altro negozio dello stesso cliente sta ancora preparando/);
  });

  it('prima della migrazione (la vista senza `carrello`): la bacheca si rilegge senza e mostra un ordine per scheda', async () => {
    mondo.conColonna = false;
    const d = await accendi();
    expect(mondo.selezioni.some((s) => /\bcarrello\b/.test(s))).toBe(true);
    expect(mondo.selezioni.some((s) => !/\bcarrello\b/.test(s)), 'la bacheca non si è riletta senza la colonna').toBe(true);
    expect(d.textContent).not.toMatch(/Non riesco|non riesco/);
    const pane = schedaDi(d, PANE);
    const frutta = schedaDi(d, FRUTTA);
    expect(pane && frutta).toBeTruthy();
    expect(pane).not.toBe(frutta);
    expect(pulsanti(pane!)).toEqual(['Accetta']);
  });
});

describe('giriDellaBacheca e mancaLaColonnaDelCarrello', () => {
  it('raggruppa per carrello nel posto del primo, e lascia a sé gli ordini senza chiave', () => {
    const giri = giriDellaBacheca([
      { id: '1', carrello: 'x' }, { id: '2', carrello: null }, { id: '3', carrello: 'x' }, { id: '4' }, { id: '5', carrello: '' },
    ]);
    expect(giri.map((g) => g.map((o) => o.id))).toEqual([['1', '3'], ['2'], ['4'], ['5']]);
  });

  it('riconosce solo l’errore della colonna del carrello', () => {
    expect(mancaLaColonnaDelCarrello({ code: '42703', message: 'column ordini_disponibili_rider.carrello does not exist' })).toBe(true);
    expect(mancaLaColonnaDelCarrello({ code: '42703', message: 'column ordini_disponibili_rider.store_lat does not exist' })).toBe(false);
    expect(mancaLaColonnaDelCarrello({ code: '42501', message: 'permission denied carrello' })).toBe(false);
    expect(mancaLaColonnaDelCarrello(null)).toBe(false);
  });
});
