// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * R08-001 (4/12/2026) — LA PAGINA DEL RESO NON OFFRE «HO CAMBIATO IDEA» SU UN ORDINE DI PANE.
 *
 * La pagina chiedeva al server (GET /api/returns/create) se il ripensamento vale solo DOPO che il
 * cliente aveva scelto «Ho cambiato idea»: all'apertura, su un ordine di solo pane, il motivo era
 * offerto e cliccabile come gli altri, e si spegneva soltanto a scelta fatta. Ora la pagina chiede
 * appena il modulo si apre (e a ogni articolo scelto): il motivo è già spento, con il perché, prima
 * di ogni clic. I motivi di difetto e di errore restano sempre sceglibili e il reso per difetto parte.
 * Il finto server risponde come quello vero (tests/unit/riparazione-r08-reso-pane-rotta.test.ts).
 */
const stato = vi.hoisted(() => ({
  ordine: null as unknown,
  chiamate: [] as Array<{ url: string; metodo: string; corpo: Record<string, unknown> | null }>,
}));

vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'o1' }), useRouter: () => ({ push: vi.fn() }) }));
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/components/ConfirmDialog', () => ({ confirmDialog: vi.fn(async () => true) }));
vi.mock('@/lib/storage/carica-immagine', () => ({ caricaImmagine: vi.fn() }));
vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: 'b1' } } }), getSession: async () => ({ data: { session: null } }) },
    from: (t: string) =>
      t === 'orders'
        ? { select: () => ({ eq: () => ({ single: async () => ({ data: stato.ordine, error: null }) }) }) }
        : { select: () => ({ eq: () => ({ in: () => ({ limit: async () => ({ data: [], error: null }) }) }) }) },
  },
}));

import NewReturnPage from '@/app/orders/[id]/return/page';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let c: HTMLDivElement;

const RIGA_PANE = '22222222-2222-4222-8222-222222222222';
const RIGA_MIELE = '33333333-3333-4333-8333-333333333333';
const RIFIUTO =
  'Questo prodotto (Pane casereccio) è escluso dal recesso: si deteriora in fretta, e per questi prodotti la legge esclude il reso per «Cambio idea» (art. 59 del Codice del Consumo). Se è arrivato difettoso o sbagliato, scegli quel motivo: la garanzia vale sempre.';
const riga = (id: string, nome: string) => ({ id, quantity: 1, unit_price: 3, product_name: nome, products: null });
function ordine(righe: unknown[]) {
  return {
    id: 'o1', total_price: 8, delivery_status: 'DELIVERED', payment_status: 'PAID',
    delivered_at: new Date(Date.now() - 86_400_000).toISOString(), created_at: new Date(Date.now() - 2 * 86_400_000).toISOString(),
    payment_method: 'card', stripe_payment_intent: 'pi_1', wallet_applied_cents: 0,
    order_items: righe,
  };
}

const pausa = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
async function aspetta() { for (let i = 0; i < 5; i++) await pausa(); }
async function monta() {
  c = document.createElement('div');
  document.body.appendChild(c);
  root = createRoot(c);
  await act(async () => root.render(createElement(NewReturnPage)));
  await aspetta();
}
const radio = (name: string, value: string) => c.querySelector(`input[type=radio][name=${name}][value="${value}"]`) as HTMLInputElement;
const ripensamento = () => radio('reason', 'CHANGED_MIND');
async function clicca(el: HTMLElement) {
  await act(async () => { el.click(); });
  await aspetta();
}
const domande = () => stato.chiamate.filter((x) => x.metodo === 'GET' && x.url.startsWith('/api/returns/create?'));
const invii = () => stato.chiamate.filter((x) => x.metodo === 'POST' && x.url === '/api/returns/create');
const pulsanteInvia = () =>
  [...c.querySelectorAll('button')].find((b) => /Invia richiesta di reso|Scegli il motivo|Scegli cosa/.test(b.textContent ?? '')) as HTMLButtonElement;

beforeEach(() => {
  stato.chiamate = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    const metodo = (init?.method ?? 'GET').toUpperCase();
    stato.chiamate.push({ url, metodo, corpo: init?.body ? JSON.parse(init.body) : null });
    if (metodo === 'POST') return new Response(JSON.stringify({ id: 'r1', status: 'REQUESTED' }), { status: 201 });
    // Come la rotta vera: il pane (Panificio) è escluso, da solo o come unico prodotto dell'ordine; il miele no.
    const u = new URL(url, 'http://localhost');
    const item = u.searchParams.get('orderItemId');
    const soloPane = (stato.ordine as { order_items: Array<{ id: string }> }).order_items.every((r) => r.id === RIGA_PANE);
    const rifiuto = item === RIGA_PANE || (!item && soloPane) ? RIFIUTO : null;
    return new Response(JSON.stringify({ ok: true, rifiuto }), { status: 200 });
  }));
});
afterEach(async () => {
  await act(async () => root.unmount());
  c.remove();
  vi.unstubAllGlobals();
});

describe('R08-001 · la pagina del reso e il ripensamento sul pane', () => {
  it('IL CASO CHE ROMPEVA — ordine di solo pane: all\'apertura, senza nessun clic, «Ho cambiato idea» è già spento e la pagina dice perché', async () => {
    stato.ordine = ordine([riga(RIGA_PANE, 'Pane casereccio')]);
    await monta();
    expect(domande().length, 'la pagina non ha chiesto al server all\'apertura del modulo').toBe(1);
    expect(ripensamento().disabled, 'la pagina offre ancora il ripensamento su un ordine di pane').toBe(true);
    expect(ripensamento().checked).toBe(false);
    expect(c.textContent).toMatch(/art\. 59/);
    expect(c.textContent).toMatch(/difettoso o sbagliato/);
  });

  it('il reso per difetto o per errore resta sempre offerto, e parte', async () => {
    stato.ordine = ordine([riga(RIGA_PANE, 'Pane casereccio')]);
    await monta();
    for (const v of ['DAMAGED', 'WRONG_ITEM', 'NOT_AS_DESCRIBED']) {
      expect(radio('reason', v).disabled, `il motivo ${v} è spento sul pane`).toBe(false);
    }
    await clicca(radio('reason', 'DAMAGED'));
    expect(pulsanteInvia().disabled).toBe(false);
    await clicca(pulsanteInvia());
    expect(invii()).toHaveLength(1);
    expect(invii()[0].corpo?.reason).toBe('DAMAGED');
  });

  it('ordine misto: scelta la riga del pane il motivo è spento prima del clic; scelto il miele torna offerto', async () => {
    stato.ordine = ordine([riga(RIGA_PANE, 'Pane casereccio'), riga(RIGA_MIELE, 'Miele di acacia')]);
    await monta();
    await clicca(radio('articolo', RIGA_PANE));
    expect(domande().some((x) => x.url.includes(`orderItemId=${RIGA_PANE}`)), 'la pagina non ha chiesto per la riga scelta').toBe(true);
    expect(ripensamento().disabled, 'scelta la riga del pane, il ripensamento è ancora offerto').toBe(true);
    expect(c.textContent).toMatch(/art\. 59/);

    await clicca(radio('articolo', RIGA_MIELE));
    expect(ripensamento().disabled, 'il miele il recesso ce l\'ha').toBe(false);
    await clicca(ripensamento());
    expect(ripensamento().checked).toBe(true);
    expect(c.textContent).not.toMatch(/art\. 59/);
  });

  it('controprova: un ordine di solo miele lascia il ripensamento sceglibile', async () => {
    stato.ordine = ordine([riga(RIGA_MIELE, 'Miele di acacia')]);
    await monta();
    expect(domande().length).toBe(1);
    expect(ripensamento().disabled).toBe(false);
    await clicca(ripensamento());
    expect(ripensamento().checked).toBe(true);
  });
});
