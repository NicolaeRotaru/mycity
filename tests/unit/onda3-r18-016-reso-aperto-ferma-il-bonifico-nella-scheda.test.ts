// @vitest-environment jsdom
/**
 * 28/11/2026 (onda 3, R18-016) — NELLA SCHEDA ORDINE DELL'AMMINISTRATORE IL RESO APERTO È UN MOTIVO DEL FERMO.
 *
 * Il giro dei bonifici salta anche gli ordini con un reso aperto (tabella `returns`, stati REQUESTED,
 * APPROVED, SHIPPED_BACK, RECEIVED: OPEN_RETURN_STATUSES in app/api/cron/release-payouts). La scheda
 * mostrava reclami e contestazioni (R21-017), non i resi: con un reso aperto il bonifico restava
 * «trattenuto» senza motivo scritto. Qui la pagina vera, montata, con lo stesso database finto di
 * riparazione-r21-reclamo-nella-scheda-ordine.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { createElement, type ReactNode } from 'react';
import { fake, disegna, type Domanda } from './aiuti/cabina-admin';

const ID = '18016000-2222-4333-8444-555555555555';
vi.mock('@/lib/supabase/client', async () => ({ supabase: (await import('./aiuti/cabina-admin')).fake }));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => createElement('a', { href }, children),
}));
vi.mock('next/navigation', () => ({ useParams: () => ({ id: ID }), useRouter: () => ({ push: () => {} }) }));
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k, useLocale: () => 'it' }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

let chiudi: (() => void) | null = null;
afterEach(() => { chiudi?.(); chiudi = null; fake.azzera(); });

const ORDINE = {
  id: ID, user_id: 'u', seller_id: 's', rider_id: null, total_price: 30, shipping_cost: 0,
  discount_amount: 0, coupon_code: null, payment_method: 'card', payment_status: 'PAID',
  delivery_status: 'DELIVERED', pickup_in_store: false, delivery_slot: null,
  created_at: '2026-11-10T10:00:00Z', accepted_at: null, ready_at: null,
  picked_up_at: null, delivered_at: '2026-11-10T12:00:00Z', canceled_at: null,
  delivery_full_name: 'Maria', delivery_phone: null, delivery_address: 'Via Roma 1', delivery_city: 'Piacenza',
  delivery_zip: '29121', delivery_notes: null, refunded_amount_cents: 0, payout_status: 'HELD',
  dispute_status: null, internal_dispute_status: null, seller: { store_name: 'Forno' }, rider: null, order_items: [],
};

async function apri(resi: Array<Record<string, unknown>> | 'guasto'): Promise<HTMLElement> {
  fake.rispondi = (q: Domanda) => {
    if (q.tabella === 'orders') return { data: { ...ORDINE }, error: null };
    if (q.tabella === 'returns') {
      if (resi === 'guasto') return { data: null, error: { message: 'rete caduta' } };
      const stati = q.filtri.status as string[] | undefined;
      return {
        data: resi.filter((r) => r.order_id === q.filtri.order_id && (!stati || stati.includes(String(r.status)))),
        error: null,
      };
    }
    return { data: [], error: null };
  };
  const mod = (await import('@/app/admin/orders/[id]/page')) as { default: () => ReactNode };
  const r = await disegna(createElement(mod.default));
  chiudi = r.chiudi;
  return r.host;
}

const bonifico = (host: HTMLElement) =>
  ([...host.querySelectorAll('dt')].find((d) => d.textContent === 'Bonifico al negozio')?.nextElementSibling as HTMLElement | null)?.textContent;

describe('R18-016 il reso aperto dice perché il bonifico è trattenuto', () => {
  it.each(['REQUESTED', 'APPROVED', 'SHIPPED_BACK', 'RECEIVED'])('reso %s: «trattenuto · fermo per: reso aperto»', async (stato) => {
    const host = await apri([{ id: 'reso-1', order_id: ID, status: stato }]);
    expect(bonifico(host)).toBe('trattenuto · fermo per: reso aperto');
  });

  it('un reso chiuso (rimborsato, rifiutato) non ferma niente: nessun motivo', async () => {
    const host = await apri([{ id: 'reso-1', order_id: ID, status: 'REFUNDED' }, { id: 'reso-2', order_id: ID, status: 'REJECTED' }]);
    expect(bonifico(host)).toBe('trattenuto');
  });

  it('la lettura dei resi caduta non diventa «nessun reso»', async () => {
    const host = await apri('guasto');
    expect(bonifico(host)).toBe('trattenuto · fermo per: resi non letti');
  });
});
