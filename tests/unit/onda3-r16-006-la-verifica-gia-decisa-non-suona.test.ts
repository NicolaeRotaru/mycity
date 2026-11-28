import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { NextRequest } from 'next/server';

/**
 * R16-006 (onda 3) — Il sorvegliante avvisava per una verifica d'identità «in attesa» anche dopo che lo
 * staff aveva approvato il fattorino o il negozio.
 *
 * Il controllo 4 di app/api/cron/operational-alerts/route.ts filtrava solo `kyc_provider_status =
 * 'PENDING'` e l'ora del controllo oltre le 48 ore, senza guardare `approval_status`: l'approvazione
 * (app/api/admin/users/[id]/moderate) non chiudeva lo stato della verifica, e un profilo già deciso
 * restava per sempre fra le «verifiche ferme». Adesso avvisa solo per chi aspetta ancora la decisione.
 *
 * Il finto database applica davvero i filtri della lettura (vedi _onda3-r16-finto-sorvegliante.ts).
 * Dati finti: nessuna persona vera.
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

async function allarmiKyc(): Promise<string[]> {
  const res = await sorvegliante({ url: 'http://localhost/api/cron/operational-alerts', headers: new Headers() } as unknown as NextRequest);
  const corpo = (await res.json()) as { details?: Array<{ key: string; type: string }> };
  return (corpo.details ?? []).filter((d) => d.type === 'KYC_PENDING_TOO_LONG').map((d) => d.key).sort();
}

const oreFa = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const verificaFerma = { kyc_provider_status: 'PENDING', kyc_provider_check_id: 'manual_1', kyc_provider_checked_at: oreFa(72) };

const salvato = { ...process.env };
beforeEach(() => {
  process.env.SUPPORT_EMAIL = 'allarmi@mycity.test';
  process.env.NEXT_PUBLIC_APP_URL = 'https://mycity.test';
  process.env.LAVORI_A_ORARIO = 'accesi';
});
afterEach(() => {
  process.env = { ...salvato };
});

describe('R16-006 — una verifica d identita gia decisa dallo staff non e piu «ferma»', () => {
  it('fattorino e negozio già approvati, con la verifica rimasta PENDING da tre giorni: nessun allarme', async () => {
    riempi({
      profiles: [
        { id: 'admin-1', role: 'admin' },
        { id: 'rider-ok', role: 'rider', full_name: 'Fattorino approvato', approval_status: 'approved', ...verificaFerma },
        { id: 'seller-ok', role: 'seller', store_name: 'Negozio approvato', approval_status: 'approved', ...verificaFerma },
      ],
      orders: [],
    });
    expect(await allarmiKyc(), 'lo staff ha già approvato, ma il sorvegliante avvisa ancora').toEqual([]);
  });

  it('rifiutati o sospesi: la decisione c è già, nessun allarme', async () => {
    riempi({
      profiles: [
        { id: 'admin-1', role: 'admin' },
        { id: 'rider-no', role: 'rider', full_name: 'Fattorino respinto', approval_status: 'rejected', ...verificaFerma },
        { id: 'seller-sosp', role: 'seller', store_name: 'Negozio sospeso', approval_status: 'suspended', ...verificaFerma },
      ],
      orders: [],
    });
    expect(await allarmiKyc()).toEqual([]);
  });

  it('chi aspetta ancora la decisione (in attesa, o senza stato) continua ad avvisare dopo 48 ore', async () => {
    riempi({
      profiles: [
        { id: 'admin-1', role: 'admin' },
        { id: 'rider-attesa', role: 'rider', full_name: 'Fattorino in attesa', approval_status: 'pending', ...verificaFerma },
        { id: 'seller-vecchio', role: 'seller', store_name: 'Negozio di prima', approval_status: null, ...verificaFerma },
        { id: 'rider-ok', role: 'rider', full_name: 'Fattorino approvato', approval_status: 'approved', ...verificaFerma },
      ],
      orders: [],
    });
    expect(await allarmiKyc()).toEqual(['KYC_PENDING_TOO_LONG|rider-attesa', 'KYC_PENDING_TOO_LONG|seller-vecchio']);
  });
});
