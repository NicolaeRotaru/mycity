// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * onda3 R04-001 — «HO CAMBIATO IDEA» SU UN PANE, QUANDO LA VERIFICA NON RISPONDE.
 *
 * La pagina del reso chiede al server (GET /api/returns/create) se l'articolo ammette il
 * ripensamento. Se quella domanda cadeva, la riga restava «già chiesta» per sempre: il motivo
 * restava scelto, nessuna parola, e sul pane il cliente scopriva il rifiuto solo all'invio, dopo
 * aver compilato tutto. Ora la pagina dice che non ha potuto verificare, nomina i prodotti esclusi
 * e offre «Riprova la verifica»: al secondo tentativo il rifiuto arriva e il motivo si spegne.
 */
const stato = vi.hoisted(() => ({ risposta: null as null | { status: number; corpo: unknown }, chiamate: [] as string[] }));

vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'o1' }), useRouter: () => ({ push: vi.fn() }) }));
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/components/ConfirmDialog', () => ({ confirmDialog: vi.fn(async () => true) }));
vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: 'b1' } } }), getSession: async () => ({ data: { session: null } }) },
    from: (t: string) =>
      t === 'orders'
        ? {
            select: () => ({
              eq: () => ({
                single: async () => ({
                  data: {
                    id: 'o1', total_price: 4, delivery_status: 'DELIVERED',
                    delivered_at: new Date(Date.now() - 86_400_000).toISOString(),
                    created_at: new Date(Date.now() - 2 * 86_400_000).toISOString(),
                    payment_method: 'card', stripe_payment_intent: 'pi_1', wallet_applied_cents: 0,
                    order_items: [{ id: 'i1', quantity: 1, unit_price: 4, product_name: 'Pane casereccio' }],
                  },
                  error: null,
                }),
              }),
            }),
          }
        : { select: () => ({ eq: () => ({ in: () => ({ limit: async () => ({ data: [], error: null }) }) }) }) },
  },
}));

import NewReturnPage from '@/app/orders/[id]/return/page';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let c: HTMLDivElement;
const pausa = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
async function aspetta() { for (let i = 0; i < 5; i++) await pausa(); }
async function monta() {
  c = document.createElement('div');
  document.body.appendChild(c);
  root = createRoot(c);
  await act(async () => root.render(createElement(NewReturnPage)));
  await aspetta();
}
const ripensamento = () => c.querySelector('input[type=radio][value=CHANGED_MIND]') as HTMLInputElement;
const pulsanteRiprova = () =>
  [...c.querySelectorAll('button')].find((b) => /Riprova la verifica/.test(b.textContent ?? '')) as HTMLButtonElement | undefined;
const RIFIUTO = 'Questo prodotto (Pane casereccio) è escluso dal recesso (art. 59 del Codice del Consumo).';

beforeEach(() => {
  stato.chiamate = [];
  stato.risposta = null;
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    stato.chiamate.push(url);
    if (!stato.risposta) throw new Error('rete giù');
    return new Response(JSON.stringify(stato.risposta.corpo), { status: stato.risposta.status });
  }));
});
afterEach(async () => {
  await act(async () => root.unmount());
  c.remove();
  vi.unstubAllGlobals();
});

describe('onda3 R04-001 · la verifica del ripensamento caduta si dice e si rifà', () => {
  it('la domanda cade: la pagina lo dice, nomina i freschi e offre di riprovare (la scelta resta)', async () => {
    await monta();
    await act(async () => { ripensamento().click(); });
    await aspetta();

    expect(stato.chiamate.filter((u) => u.startsWith('/api/returns/create?')).length).toBe(1);
    expect(ripensamento().checked, 'senza risposta la pagina non decide al buio').toBe(true);
    expect(c.textContent).toMatch(/Non sono riuscito a verificare/);
    expect(c.textContent).toMatch(/Pane, dolci/);
    expect(pulsanteRiprova(), 'manca «Riprova la verifica»: la riga resterebbe «già chiesta» per sempre').toBeTruthy();
  });

  it('«Riprova la verifica» rifà la domanda: arriva il rifiuto e «Ho cambiato idea» si spegne', async () => {
    await monta();
    await act(async () => { ripensamento().click(); });
    await aspetta();
    expect(pulsanteRiprova()).toBeTruthy();

    stato.risposta = { status: 200, corpo: { ok: true, rifiuto: RIFIUTO } };
    await act(async () => { pulsanteRiprova()!.click(); });
    await aspetta();

    expect(stato.chiamate.filter((u) => u.startsWith('/api/returns/create?')).length).toBe(2);
    expect(ripensamento().disabled).toBe(true);
    expect(ripensamento().checked).toBe(false);
    expect(c.textContent).toMatch(/art\. 59/);
    expect(c.textContent).not.toMatch(/Non sono riuscito a verificare/);
  });

  it('una risposta 500 vale come domanda caduta, non come «nessun rifiuto»', async () => {
    stato.risposta = { status: 500, corpo: { error: 'giù' } };
    await monta();
    await act(async () => { ripensamento().click(); });
    await aspetta();
    expect(pulsanteRiprova()).toBeTruthy();
    expect(c.textContent).toMatch(/Non sono riuscito a verificare/);
  });
});
