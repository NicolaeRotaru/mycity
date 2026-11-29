import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { NextRequest } from 'next/server';

/**
 * Onda 3 · R06-007 — La rotta delle email a orario (app/api/cron/send-emails) si creava un suo client
 * amministrativo (`createClient` con la chiave di servizio) a ogni giro, doppione di `getAdminSupabase`
 * (lib/supabase/server.ts), che il client lo riusa (#245) e dice da solo «non configurato».
 *
 * Qui `getAdminSupabase` è finto e `createClient` lancia: la rotta deve prendere la coda dal client di
 * tutti, e senza la chiave di servizio rispondere 503 come prima.
 */
const stato = vi.hoisted(() => ({ prese: 0, rotto: false }));

vi.mock('@/lib/api/middleware', () => ({ withCronAuth: (g: (r: unknown) => unknown) => (r: unknown) => g(r) }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true, id: 'finta' })) }));
vi.mock('@/lib/email/sentinella-posta-ordini', () => ({ controllaPostaDegliOrdini: vi.fn(async () => ({ stato: 'nessun-ordine' })) }));
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => {
    throw new Error('la rotta si è creata un client suo');
  },
}));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => {
    if (stato.rotto) throw new Error('Supabase service non configurato');
    const catena: Record<string, unknown> = {};
    for (const m of ['update', 'select', 'eq', 'is', 'lt', 'lte', 'not', 'neq', 'in', 'gte', 'limit', 'order']) catena[m] = () => catena;
    catena.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null, count: 0 }).then(ok);
    return {
      rpc: async (nome: string) => {
        if (nome === 'claim_pending_emails') stato.prese++;
        return { data: [], error: null };
      },
      from: () => catena,
      auth: { admin: { getUserById: async () => ({ data: null, error: null }) } },
    };
  },
}));

import { GET as giroDellaCoda } from '@/app/api/cron/send-emails/route';

const bussa = () => giroDellaCoda(new Request('https://mycity.test/api/cron/send-emails') as unknown as NextRequest);

beforeEach(() => {
  stato.prese = 0;
  stato.rotto = false;
  // Senza la chiave di servizio nell'ambiente: la rotta di prima rispondeva 503 prima di toccare la coda.
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '');
  process.env.LAVORI_A_ORARIO = 'accesi';
});

describe('Onda 3 · R06-007 — il giro della coda email prende il client di servizio di tutti', () => {
  it('prende la coda da getAdminSupabase, senza crearsi un client suo', async () => {
    const res = await bussa();
    expect(res.status, 'la rotta non ha usato getAdminSupabase').toBe(200);
    expect(stato.prese).toBe(1);
  });

  it('senza la chiave di servizio risponde 503 «non configurato», come prima', async () => {
    stato.rotto = true;
    const res = await bussa();
    expect(res.status).toBe(503);
  });
});
