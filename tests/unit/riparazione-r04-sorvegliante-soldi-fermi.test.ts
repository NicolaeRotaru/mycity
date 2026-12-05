import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { NextRequest } from 'next/server';

/**
 * R04-002 — Un ordine pagato con la carta, annullato e mai rimborsato non faceva suonare nessun allarme.
 *
 * Il sorvegliante (app/api/cron/operational-alerts/route.ts) guardava gli ordini «vivi» e i bonifici in
 * attesa, mai lo stato finale sbagliato: annullato con la carta ancora pagata, o il bonifico al negozio
 * con lo storno non riuscito (REVERSAL_FAILED). Rispondeva «No anomalies detected» mentre il cliente
 * aveva pagato per niente. Adesso due controlli sullo STATO, ognuno con la sua lettura che, se cade,
 * finisce fra i controlli saltati.
 *
 * Il finto database applica davvero i filtri (tests/unit/_onda3-r16-finto-sorvegliante.ts). Dati finti.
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
            guasti.letture.some((g) => g([['from', [nome]], ...chiamate]))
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

describe('R04-002 — il sorvegliante vede l ordine annullato e pagato', () => {
  it('carta pagata, annullato da un ora, niente rimborsato: suona ANNULLATO_NON_RIMBORSATO (e non «nessuna anomalia»)', async () => {
    riempi({
      profiles: [{ id: 'admin-1', role: 'admin' }, negozio],
      orders: [{ ...annullatoConCarta, id: 'ord-annullato-pagato', canceled_at: minutiFa(60) }],
    });
    const { corpo } = await giro();
    expect(corpo.message).not.toBe('No anomalies detected');
    expect(chiavi(corpo, 'ANNULLATO_NON_RIMBORSATO')).toEqual(['ANNULLATO_NON_RIMBORSATO|ord-annullato-pagato']);
  });

  it('rimborsato solo in parte (PARTIALLY_REFUNDED, 5 € su 18): suona; senza ora dell annullo conta dalla nascita', async () => {
    riempi({
      profiles: [{ id: 'admin-1', role: 'admin' }, negozio],
      orders: [
        { ...annullatoConCarta, id: 'ord-in-parte', payment_status: 'PARTIALLY_REFUNDED', refunded_amount_cents: 500, canceled_at: minutiFa(45) },
        { ...annullatoConCarta, id: 'ord-senza-ora', canceled_at: null },
      ],
    });
    const { corpo } = await giro();
    expect(chiavi(corpo, 'ANNULLATO_NON_RIMBORSATO')).toEqual(['ANNULLATO_NON_RIMBORSATO|ord-in-parte', 'ANNULLATO_NON_RIMBORSATO|ord-senza-ora']);
  });

  it('non suona per chi è già rimborsato, per i contanti, né per l annullo di dieci minuti fa (il rimborso è in corso)', async () => {
    riempi({
      profiles: [{ id: 'admin-1', role: 'admin' }, negozio],
      orders: [
        { ...annullatoConCarta, id: 'ord-rimborsato', payment_status: 'REFUNDED', refunded_amount_cents: 1800, canceled_at: minutiFa(60) },
        { ...annullatoConCarta, id: 'ord-contanti', payment_method: 'cod', payment_status: 'FAILED', stripe_payment_intent: null, canceled_at: minutiFa(60) },
        { ...annullatoConCarta, id: 'ord-appena-annullato', canceled_at: minutiFa(10) },
        { ...annullatoConCarta, id: 'ord-pieno-ma-paid', refunded_amount_cents: 1800, canceled_at: minutiFa(60) },
      ],
    });
    const { corpo } = await giro();
    expect(chiavi(corpo, 'ANNULLATO_NON_RIMBORSATO')).toEqual([]);
  });

  it('il bonifico col recupero non riuscito (REVERSAL_FAILED) suona STORNO_FALLITO', async () => {
    riempi({
      profiles: [{ id: 'admin-1', role: 'admin' }, negozio],
      orders: [
        {
          id: 'ord-storno-caduto', seller_id: 'neg-1', profiles: { store_name: 'Forno di prova' }, payment_method: 'card',
          payment_status: 'REFUNDED', delivery_status: 'DELIVERED', payout_status: 'REVERSAL_FAILED',
          reversal_error: 'insufficient funds', created_at: minutiFa(2000), delivered_at: minutiFa(1900),
        },
      ],
    });
    const { corpo } = await giro();
    expect(corpo.message).not.toBe('No anomalies detected');
    expect(chiavi(corpo, 'STORNO_FALLITO')).toEqual(['STORNO_FALLITO|ord-storno-caduto']);
  });

  it('se le due letture cadono, il giro non si dichiara sano: ognuna finisce fra i controlli saltati', async () => {
    riempi({ profiles: [{ id: 'admin-1', role: 'admin' }], orders: [] });
    guasti.letture.push((c) => c.some(([m, a]) => m === 'eq' && a[0] === 'delivery_status' && a[1] === 'CANCELED'));
    guasti.letture.push((c) => c.some(([m, a]) => m === 'eq' && a[0] === 'payout_status' && a[1] === 'REVERSAL_FAILED'));
    const { status, corpo } = await giro();
    expect(status).toBe(500);
    expect(corpo.controlliSaltati).toEqual(expect.arrayContaining(['ordini annullati e non rimborsati', 'storni dei bonifici non riusciti']));
  });
});
