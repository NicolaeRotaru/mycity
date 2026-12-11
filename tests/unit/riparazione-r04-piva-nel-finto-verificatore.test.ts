import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { KycProvider } from '@/lib/kyc/types';

/**
 * Il finto verificatore (solo sviluppo e prove) rifiutava le 11 cifre nude che salva il modulo del
 * negozio e accettava «I12345678901». Il verificatore di produzione non cambia.
 */
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

const iva = (p: KycProvider, v: string) => (p.verifyVatNumber as NonNullable<KycProvider['verifyVatNumber']>)(v);

beforeEach(() => { vi.resetModules(); vi.stubEnv('KYC_PROVIDER', ''); vi.stubEnv('KYC_API_KEY', ''); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('partita IVA nel finto verificatore', () => {
  it('11 cifre nude e «IT» + 11 cifre sono valide; «I» + 11 cifre no', async () => {
    const { getKycProvider } = await import('@/lib/kyc/providers');
    const p = getKycProvider();
    expect((await iva(p, '12345678901')).valid).toBe(true);
    expect((await iva(p, 'IT12345678901')).valid).toBe(true);
    expect((await iva(p, ' it 12345678901 ')).valid).toBe(true);
    expect((await iva(p, 'I12345678901')).valid).toBe(false);
    expect((await iva(p, '1234567890')).valid).toBe(false);
    expect((await iva(p, 'IT1234567890A')).valid).toBe(false);
  });

  it('in produzione il verificatore resta VIES, che non e il finto', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const fetchFinta = vi.fn(async () => new Response(JSON.stringify({ isValid: false }), { status: 200 }));
    vi.stubGlobal('fetch', fetchFinta);
    const { getKycProvider } = await import('@/lib/kyc/providers');
    const r = await iva(getKycProvider(), '12345678901');
    expect(r.valid).toBe(false);
    expect(fetchFinta).toHaveBeenCalledTimes(1);
  });
});
