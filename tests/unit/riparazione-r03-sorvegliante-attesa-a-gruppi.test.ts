import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { NextRequest } from 'next/server';

/**
 * R03-013 — Con molti allarmi nuovi il sorvegliante non manda tutto a ogni giro: la memoria dell'attesa
 * (operational_alert_log) si legge a gruppi di chiavi, non con una sola lettura dall'indirizzo lunghissimo.
 * Qui il «server» rifiuta una lettura con più di 50 chiavi (come un indirizzo troppo lungo).
 */

const guasti = vi.hoisted(() => ({ letture: [] as Array<(chiamate: Array<[string, unknown[]]>) => boolean> }));

vi.mock('@/lib/api/middleware', () => ({ withCronAuth: (g: (r: unknown) => unknown) => (r: unknown) => g(r) }));
vi.mock('@/lib/supabase/server', async () => {
  const { fintoSupabase, tabella } = await import('./_onda3-r16-finto-sorvegliante');
  /** La lettura che combacia con un guasto risponde con un errore; le altre vanno al finto database. */
  const conGuasto = (nome: string) => {
    const dentro = tabella(nome) as Record<string, (...a: unknown[]) => unknown>;
    const chiamate: Array<[string, unknown[]]> = [];
    const fuori: Record<string, unknown> = new Proxy({}, {
      get(_t, k) {
        if (k === 'then') {
          return (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) =>
            (nome === 'operational_alert_log' && chiamate.some(([m, a]) => m === 'in' && (a[1] as unknown[]).length > 50)) || guasti.letture.some((g) => g([['from', [nome]], ...chiamate]))
              ? Promise.resolve({ data: null, error: { message: 'lettura caduta' } }).then(ok, ko)
              : (dentro.then as (a: unknown, b: unknown) => Promise<unknown>)(ok, ko);
        }
        return (...a: unknown[]) => {
          chiamate.push([String(k), a]);
          dentro[String(k)](...a);
          return fuori;
        };
      },
    });
    return fuori;
  };
  return { getAdminSupabase: () => ({ ...fintoSupabase(), from: (t: string) => conGuasto(t) }) };
});
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true, id: 'finta' })) }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));

import { POST as sorvegliante } from '@/app/api/cron/operational-alerts/route';
import { riempi } from './_onda3-r16-finto-sorvegliante';

type Corpo = { message?: string; controlliSaltati?: string[]; details?: Array<{ key: string; type: string; detail: string }> };

async function giro(): Promise<{ status: number; corpo: Corpo }> {
  const res = await sorvegliante({ url: 'http://localhost/api/cron/operational-alerts', headers: new Headers() } as unknown as NextRequest);
  return { status: res.status, corpo: (await res.json()) as Corpo };
}
const chiavi = (c: Corpo, tipo: string) => (c.details ?? []).filter((d) => d.type === tipo).map((d) => d.key).sort();

const ADESSO = new Date('2026-12-05T11:30:00.000Z'); // sabato, 12:30 a Piacenza
const minutiFa = (m: number) => new Date(ADESSO.getTime() - m * 60_000).toISOString();

const negozio = { id: 'neg-1', role: 'seller', store_name: 'Forno di prova' };
const annullatoConCarta = {
  seller_id: 'neg-1',
  profiles: { store_name: 'Forno di prova' },
  payment_method: 'card',
  payment_status: 'PAID',
  delivery_status: 'CANCELED',
  stripe_payment_intent: 'pi_finto',
  total_price: 18,
  refunded_amount_cents: 0,
  created_at: minutiFa(300),
};

const salvato = { ...process.env };
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(ADESSO);
  guasti.letture.length = 0;
  process.env.SUPPORT_EMAIL = 'allarmi@mycity.test';
  process.env.NEXT_PUBLIC_APP_URL = 'https://mycity.test';
  process.env.LAVORI_A_ORARIO = 'accesi';
});
afterEach(() => {
  vi.useRealTimers();
  process.env = { ...salvato };
});

describe('R03-013 — la memoria dell attesa si legge a gruppi', () => {
  it('trenta ordini annullati e non rimborsati: la lettura dell attesa non cade e il giro non si dichiara in errore', async () => {
    riempi({
      profiles: [{ id: 'admin-1', role: 'admin' }, negozio],
      orders: Array.from({ length: 30 }, (_, i) => ({ ...annullatoConCarta, id: `ord-${i}`, canceled_at: minutiFa(60 + i) })),
    });
    const { status, corpo } = await giro();
    expect(chiavi(corpo, 'ANNULLATO_NON_RIMBORSATO')).toHaveLength(30);
    expect((corpo as { problemi?: string[] }).problemi ?? []).not.toContain('attesa di sei ore non letta');
    expect(status).toBe(200);
  });
});
