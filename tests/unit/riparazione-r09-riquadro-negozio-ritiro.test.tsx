import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { queryKeys } from '@/lib/queries/keys';

/**
 * Sulla pagina dell'ordine del cliente, col ritiro in negozio il riquadro del negozio non deve
 * mostrare nome, via e CAP del cliente come se fossero l'indirizzo di consegna.
 */
const ID = '11111111-2222-3333-4444-555555555555';
const stato = vi.hoisted(() => ({ ordine: {} as Record<string, unknown> }));

vi.mock('react', async (orig) => {
  const vero = await orig<typeof import('react')>();
  return { ...vero, use: (p: { valore: unknown }) => p.valore };
});
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }) }));
vi.mock('@/lib/supabase/client', () => ({ supabase: {} }));
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  useMutation: () => ({ mutate: vi.fn(), isPending: false }),
  useQuery: (o: { queryKey: unknown[] }) => {
    if (JSON.stringify(o.queryKey) === JSON.stringify(queryKeys.orders.detail(ID))) {
      return { data: stato.ordine, isLoading: false, isError: false, refetch: vi.fn() };
    }
    return { data: undefined, isLoading: false, isError: false, refetch: vi.fn() };
  },
}));

const { default: Pagina } = await import('@/app/orders/[id]/page');
const disegna = () =>
  renderToStaticMarkup(<Pagina params={{ valore: { id: ID } } as unknown as Promise<{ id: string }>} />);

const ordine = (pickup: boolean) => ({
  id: ID, total_price: 12, shipping_cost: 0, delivery_fee_cents: 0, discount_amount: 0, wallet_applied_cents: 0,
  pickup_in_store: pickup, delivery_slot: null, delivery_status: 'ACCEPTED', payment_status: 'pending',
  payment_method: 'cod', created_at: '2026-11-05T09:00:00Z', accepted_at: '2026-11-05T09:05:00Z',
  delivery_full_name: 'Maria Rossi', delivery_phone: '3331112222', delivery_address: 'Via dei Mille 4',
  delivery_city: 'Piacenza', delivery_zip: '29121', delivery_notes: null, seller_id: 's1',
  seller: { store_name: 'Forno Bianchi', store_logo: null, store_phone: null, store_address: 'Corso Vittorio 10, Piacenza', store_lat: null, store_lng: null },
  rider: null, order_items: [],
});

describe('riquadro del negozio nella pagina dell’ordine del cliente', () => {
  it('col ritiro non mostra l’indirizzo del cliente e dice dove ritirare', () => {
    stato.ordine = ordine(true);
    const html = disegna();
    expect(html).not.toContain('Via dei Mille');
    expect(html).not.toContain('29121');
    expect(html).toContain('Corso Vittorio 10');
  });

  it('con la consegna mostra ancora l’indirizzo del cliente', () => {
    stato.ordine = ordine(false);
    const html = disegna();
    expect(html).toContain('Via dei Mille 4');
    expect(html).toContain('29121 Piacenza');
  });
});
