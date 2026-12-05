import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { queryKeys } from '@/lib/queries/keys';

/**
 * R04 — Il negozio vede quale taglia o formato ha scelto il cliente.
 *
 * La cassa scrive la variante in `order_items.variant_label` e il nome copiato sulla riga resta
 * quello del prodotto. Il riquadro «Da preparare» della scheda ordine del negozio mostrava solo il
 * nome: «Focaccia ×1» per il formato da 1 kg, e due righe identiche «Maglietta ×1» per S e L.
 */

const ID = '11111111-2222-3333-4444-555555555555';
const stato = vi.hoisted(() => ({ ordine: {} as Record<string, unknown> }));

vi.mock('react', async (orig) => {
  const vero = await orig<typeof import('react')>();
  return { ...vero, use: (p: { valore: unknown }) => p.valore };
});
vi.mock('@/lib/supabase/client', () => ({ supabase: {} }));
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  useMutation: () => ({ mutate: vi.fn(), isPending: false }),
  useQuery: (o: { queryKey: unknown[] }) => {
    if (JSON.stringify(o.queryKey) === JSON.stringify(queryKeys.seller.order(ID))) {
      return { data: stato.ordine, isLoading: false, isError: false, refetch: vi.fn(), dataUpdatedAt: 0, errorUpdatedAt: 0 };
    }
    return { data: undefined, isLoading: false, isError: false, refetch: vi.fn() };
  },
}));

const { default: Pagina } = await import('@/app/seller/orders/[id]/page');
const disegna = () =>
  renderToStaticMarkup(createElement(Pagina, { params: { valore: { id: ID } } as unknown as Promise<{ id: string }> }));

/** Solo il riquadro «Da preparare»: dal suo titolo al riepilogo dei prezzi. */
const daPreparare = (html: string) => {
  const inizio = html.indexOf('Da preparare');
  expect(inizio, 'il riquadro «Da preparare» non c’è').toBeGreaterThan(-1);
  const fine = html.indexOf('Subtotale', inizio);
  return html.slice(inizio, fine > inizio ? fine : undefined);
};

const riga = (id: string, nome: string, variante: string | null, prezzo: number) => ({
  id, quantity: 1, unit_price: prezzo, product_name: nome, product_image: null,
  variant_label: variante, products: { name: nome, images: null },
});

const ordine = (order_items: unknown[]) => ({
  id: ID, user_id: 'b1', delivery_status: 'NEW', created_at: '2026-12-08T09:00:00Z',
  pickup_in_store: false, total_price: 7, shipping_cost: 0, payment_method: 'cod', rider_id: null,
  delivery_slot: null, rider: null, seller: null, order_items,
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-08T09:05:00Z'));
  stato.ordine = ordine([]);
});

describe('R04 · la variante nel riquadro «Da preparare» del negozio', () => {
  it('la focaccia da 1 kg dice «1 kg», non solo «Focaccia»', () => {
    stato.ordine = ordine([riga('r1', 'Focaccia', '1 kg', 7)]);
    const riquadro = daPreparare(disegna());
    expect(riquadro).toContain('Focaccia');
    expect(riquadro).toContain('1 kg');
  });

  it('due taglie dello stesso capo non sono più due righe identiche', () => {
    stato.ordine = ordine([riga('r1', 'Maglietta', 'Taglia S', 15), riga('r2', 'Maglietta', 'Taglia L', 15)]);
    const riquadro = daPreparare(disegna());
    expect(riquadro).toContain('Taglia S');
    expect(riquadro).toContain('Taglia L');
  });

  it('una riga senza variante (o con solo spazi) resta col solo nome', () => {
    stato.ordine = ordine([riga('r1', 'Pane', null, 3), riga('r2', 'Grissini', '   ', 2)]);
    const riquadro = daPreparare(disegna());
    expect(riquadro).toContain('Pane');
    expect(riquadro).toContain('Grissini');
    expect(riquadro).not.toMatch(/<p[^>]*>\s*<\/p>/);
  });
});
