/**
 * R08-001 — Nella risposta del giro notturno il negozio in attesa si conta una volta sola:
 * in `rinviatePerOrdiniAperti`, non anche in `rinviate`. Giro vero con finto database in memoria.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fintoGiroNotturno } from './aiuti/finto-giro-notturno';

const mondo = vi.hoisted(() => ({ admin: null as unknown }));
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => mondo.admin }));
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn(), spesa: vi.fn() },
}));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));

import { POST } from '@/app/api/cron/process-deletions/route';

const NEGOZIO = '00000000-0000-4000-8000-0000000000f5';
const ADESSO = new Date('2026-12-09T04:00:00+01:00').getTime();
const CHIESTA = new Date('2026-12-01T10:00:00+01:00').toISOString();

const segretoSalvato = process.env.CRON_SECRET;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(ADESSO);
  process.env.CRON_SECRET = 'segreto-dei-lavori';
});
afterEach(() => {
  vi.useRealTimers();
  process.env.CRON_SECRET = segretoSalvato;
});

describe('R08-001 · il negozio in attesa non si conta due volte nella risposta', () => {
  it('un negozio con il bonifico fallito: rinviatePerOrdiniAperti 1, rinviate 0', async () => {
    const giro = fintoGiroNotturno({
      tabelle: {
        profiles: [
          { id: 'admin-1', role: 'admin' },
          { id: NEGOZIO, role: 'seller', deletion_requested_at: CHIESTA },
        ],
        orders: [
          { id: 'abc123de-0000-4000-8000-000000000001', seller_id: NEGOZIO, delivery_status: 'DELIVERED', payment_status: 'PAID', payout_status: 'FAILED' },
        ],
        notifications: [],
        cron_heartbeats: [],
        cod_reconciliations: [],
      },
      rpc: { process_expired_deletions: { data: [], error: null } },
      indirizzi: { [NEGOZIO]: 'fornaio@example.it' },
    });
    mondo.admin = giro.admin;
    const r = await POST(
      new Request('http://localhost/api/cron/process-deletions', {
        method: 'POST',
        headers: { authorization: 'Bearer segreto-dei-lavori' },
      }) as never,
    );
    const corpo = (await r.json()) as { rinviate: number; rinviatePerOrdiniAperti: number };
    expect(corpo.rinviatePerOrdiniAperti).toBe(1);
    expect(corpo.rinviate, 'lo stesso negozio è contato anche in rinviate').toBe(0);
  });
});
