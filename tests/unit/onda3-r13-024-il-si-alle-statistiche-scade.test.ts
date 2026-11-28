import { describe, it, expect, vi } from 'vitest';

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));

import { analyticsConsentita, consensoAncoraValido } from '@/lib/analytics/server';
import { CONSENT_MAX_AGE_DAYS, CONSENT_VERSION } from '@/lib/consent';

/**
 * 28/11/2026 (R13-024, onda 3) — IL SERVER NON MANDA L'ACQUISTO CON UN SÌ SCADUTO O VECCHIO.
 *
 * `analyticsConsentita` guardava solo `valore === true` dell'ultima riga di consent_log: un sì di
 * più di sei mesi fa, o dato per l'informativa della versione 1, faceva partire l'acquisto verso
 * Google e PostHog col codice del cliente (contaAcquisto, dalla cassa in contanti e dal webhook della
 * carta). Il browser lo dà per scaduto dopo CONSENT_MAX_AGE_DAYS e scarta le versioni diverse da
 * CONSENT_VERSION: ora il server fa lo stesso.
 */
const GIORNO = 86_400_000;
const fra = (giorniFa: number) => new Date(Date.now() - giorniFa * GIORNO).toISOString();

/** Il registro dei consensi con un'ultima riga sola, come la legge `analyticsConsentita`. */
function registro(riga: Record<string, unknown> | null) {
  const b: Record<string, unknown> = {
    select: () => b, eq: () => b, order: () => b, limit: () => b,
    maybeSingle: async () => ({ data: riga, error: null }),
  };
  // Onda 3 (CUC-R11-001): la funzione chiede il client vero ristretto a `from`; il finto lo imita.
  return { from: () => b } as unknown as Parameters<typeof analyticsConsentita>[0];
}

describe('R13-024 — il sì alle statistiche vale sei mesi e per l informativa di oggi', () => {
  it('IL CASO CHE ROMPEVA — un sì di sette mesi fa non fa partire l acquisto', async () => {
    const riga = { valore: true, versione_testo: String(CONSENT_VERSION), created_at: fra(CONSENT_MAX_AGE_DAYS + 30) };
    expect(await analyticsConsentita(registro(riga), 'cliente-1')).toBe(false);
  });

  it('IL CASO CHE ROMPEVA — un sì dato per l informativa vecchia (versione 1) non vale', async () => {
    const riga = { valore: true, versione_testo: '1', created_at: fra(5) };
    expect(await analyticsConsentita(registro(riga), 'cliente-1')).toBe(false);
  });

  it('un sì recente per l informativa di oggi vale', async () => {
    const riga = { valore: true, versione_testo: String(CONSENT_VERSION), created_at: fra(5) };
    expect(await analyticsConsentita(registro(riga), 'cliente-1')).toBe(true);
  });

  it('un no, una riga senza versione o senza data, e nessuna riga: no', async () => {
    expect(await analyticsConsentita(registro({ valore: false, versione_testo: String(CONSENT_VERSION), created_at: fra(1) }), 'c')).toBe(false);
    expect(await analyticsConsentita(registro({ valore: true, versione_testo: null, created_at: fra(1) }), 'c')).toBe(false);
    expect(await analyticsConsentita(registro({ valore: true, versione_testo: String(CONSENT_VERSION), created_at: null }), 'c')).toBe(false);
    expect(await analyticsConsentita(registro(null), 'c')).toBe(false);
  });

  it('il confine: l ultimo giorno dei sei mesi vale, il giorno dopo no', () => {
    const adesso = Date.parse('2026-11-28T12:00:00Z');
    const v = String(CONSENT_VERSION);
    expect(consensoAncoraValido({ valore: true, versione_testo: v, created_at: new Date(adesso - CONSENT_MAX_AGE_DAYS * GIORNO).toISOString() }, adesso)).toBe(true);
    expect(consensoAncoraValido({ valore: true, versione_testo: v, created_at: new Date(adesso - CONSENT_MAX_AGE_DAYS * GIORNO - 1000).toISOString() }, adesso)).toBe(false);
  });
});
