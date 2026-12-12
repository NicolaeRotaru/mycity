import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { NextRequest } from 'next/server';

/**
 * R03-014 — Il sorvegliante guardava sempre le stesse prime venti righe: una anomalia nuova oltre le
 * prime venti non suonava mai. Adesso le letture mettono per primi i casi più recenti (quelli che non
 * hanno ancora suonato), e gli ordini fermi in NEW si leggono a pagine: l'ordine «per domani», che si
 * scarta, non tiene più il posto agli altri.
 * Il finto database applica davvero i filtri, l'ordine e il limite (tests/unit/_onda3-r16-finto-sorvegliante.ts).
 */
vi.mock('@/lib/api/middleware', () => ({ withCronAuth: (g: (r: unknown) => unknown) => (r: unknown) => g(r) }));
vi.mock('@/lib/supabase/server', async () => {
  const { fintoSupabase } = await import('./_onda3-r16-finto-sorvegliante');
  return { getAdminSupabase: () => fintoSupabase() };
});
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true, id: 'finta' })) }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));

import { POST as sorvegliante } from '@/app/api/cron/operational-alerts/route';
import { riempi } from './_onda3-r16-finto-sorvegliante';

type Corpo = { details?: Array<{ key: string; type: string }> };
async function giro(): Promise<Corpo> {
  const res = await sorvegliante({ url: 'http://localhost/api/cron/operational-alerts', headers: new Headers() } as unknown as NextRequest);
  return (await res.json()) as Corpo;
}
const chiavi = (c: Corpo, tipo: string) => (c.details ?? []).filter((d) => d.type === tipo).map((d) => d.key);

const ADESSO = new Date('2026-12-05T11:30:00.000Z');
const minutiFa = (m: number) => new Date(ADESSO.getTime() - m * 60_000).toISOString();
const negozio = { id: 'neg-1', role: 'seller', store_name: 'Forno di prova' };

const salvato = { ...process.env };
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(ADESSO);
  process.env.SUPPORT_EMAIL = 'allarmi@mycity.test';
  process.env.NEXT_PUBLIC_APP_URL = 'https://mycity.test';
  process.env.LAVORI_A_ORARIO = 'accesi';
});
afterEach(() => {
  vi.useRealTimers();
  process.env = { ...salvato };
});

describe('R03-014 — oltre le prime venti anomalie', () => {
  it('bonifici anomali: venticinque vecchi e uno nuovo, il nuovo suona', async () => {
    const vecchi = Array.from({ length: 25 }, (_, i) => ({
      id: `vecchio-${i}`, delivery_status: 'DELIVERED', payout_status: 'FAILED', rider_payout_status: null, delivered_at: minutiFa(600 + i),
    }));
    riempi({
      profiles: [{ id: 'admin-1', role: 'admin' }, negozio],
      orders: [...vecchi, { id: 'nuovo', delivery_status: 'DELIVERED', payout_status: 'FAILED', rider_payout_status: null, delivered_at: minutiFa(90) }],
    });
    expect(chiavi(await giro(), 'PAYOUT_STUCK')).toContain('PAYOUT_STUCK|nuovo');
  });

  it('ordini fermi in NEW: venticinque «per domani» (che si scartano) non nascondono l ordine vero', async () => {
    const perDomani = Array.from({ length: 25 }, (_, i) => ({
      id: `domani-${i}`, delivery_status: 'NEW', delivery_slot: 'Domani · 9:00–12:00', created_at: minutiFa(300 + i),
      total_price: 10, seller_id: 'neg-1', profiles: { store_name: 'Forno di prova', store_hours: null },
    }));
    // Nato 170 minuti fa, senza fascia: scade fra 10 minuti, quindi si segnala.
    const vero = {
      id: 'vero', delivery_status: 'NEW', delivery_slot: null, created_at: minutiFa(170),
      total_price: 10, seller_id: 'neg-1', profiles: { store_name: 'Forno di prova', store_hours: null },
    };
    riempi({ profiles: [{ id: 'admin-1', role: 'admin' }, negozio], orders: [...perDomani, vero] });
    expect(chiavi(await giro(), 'ORDER_STUCK_NEW')).toEqual(['ORDER_STUCK_NEW|vero']);
  });

  it('ordini fermi in NEW: anche se l ordine vero è oltre la prima pagina, si trova', async () => {
    const perDomani = Array.from({ length: 25 }, (_, i) => ({
      id: `domani-${i}`, delivery_status: 'NEW', delivery_slot: 'Domani · 9:00–12:00', created_at: minutiFa(100 + i),
      total_price: 10, seller_id: 'neg-1', profiles: { store_name: 'Forno di prova', store_hours: null },
    }));
    const vero = {
      id: 'vero', delivery_status: 'NEW', delivery_slot: null, created_at: minutiFa(170),
      total_price: 10, seller_id: 'neg-1', profiles: { store_name: 'Forno di prova', store_hours: null },
    };
    riempi({ profiles: [{ id: 'admin-1', role: 'admin' }, negozio], orders: [...perDomani, vero] });
    expect(chiavi(await giro(), 'ORDER_STUCK_NEW')).toEqual(['ORDER_STUCK_NEW|vero']);
  });
  const ordineFermo = (id: string, minuti: number, slot: string | null) => ({
    id, delivery_status: 'NEW', delivery_slot: slot, created_at: minutiFa(minuti),
    total_price: 10, seller_id: 'neg-1', profiles: { store_name: 'Forno di prova', store_hours: null },
  });

  it('ordini fermi in NEW: venti con lo stesso created_at a cavallo della pagina, l ultimo non si perde', async () => {
    // Diciannove «per domani» e poi `domani-19` e `vero`, gli ultimi due entrambi a 170 minuti fa:
    // la prima pagina si chiude su `domani-19`, e `vero` ha lo stesso created_at del cursore.
    const perDomani = Array.from({ length: 19 }, (_, i) => ordineFermo(`domani-${i}`, 100 + i, 'Domani · 9:00–12:00'));
    riempi({
      profiles: [{ id: 'admin-1', role: 'admin' }, negozio],
      orders: [...perDomani, ordineFermo('domani-19', 170, 'Domani · 9:00–12:00'), ordineFermo('vero', 170, null)],
    });
    expect(chiavi(await giro(), 'ORDER_STUCK_NEW')).toEqual(['ORDER_STUCK_NEW|vero']);
  });

  it('ordini fermi in NEW: si leggono al massimo dieci pagine', async () => {
    // 250 «per domani» e, più vecchio di tutti, l ordine vero: dopo dieci pagine da venti (200 righe) non si arriva a lui.
    const perDomani = Array.from({ length: 250 }, (_, i) => ordineFermo(`domani-${i}`, 100 + i, 'Domani · 9:00–12:00'));
    riempi({
      profiles: [{ id: 'admin-1', role: 'admin' }, negozio],
      orders: [...perDomani, ordineFermo('vero', 1000, null)],
    });
    expect(chiavi(await giro(), 'ORDER_STUCK_NEW')).toEqual([]);
  });
});
