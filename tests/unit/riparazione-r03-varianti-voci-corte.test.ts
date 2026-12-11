import { describe, it, expect, beforeEach, vi } from 'vitest';

/**
 * R03 — Nei suggerimenti di varianti ogni voce dell'elenco si taglia a 80 caratteri
 * e un elenco di opzioni scritto male è una richiesta sbagliata (400), non un 500.
 */
const FAKE_USER = { id: 'seller-1', email: 's@x.com' };
vi.mock('@/lib/api/middleware', () => ({
  withSellerAuth: (h: (ctx: { user: typeof FAKE_USER; req: Request }) => unknown) => (req: Request) => h({ user: FAKE_USER, req }),
}));
const runMessageMock = vi.fn();
vi.mock('@/lib/ai/moderation', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/ai/moderation')>();
  return { ...actual, assertSafeText: async () => undefined };
});
vi.mock('@/lib/ai/run', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/ai/run')>();
  return { ...actual, runMessage: (...a: unknown[]) => runMessageMock(...a) };
});
vi.mock('@/lib/funzioni-al-lancio', async (o) => ({ ...((await o()) as Record<string, unknown>), AI_NEGOZI_ACCESA: true }));

import { POST } from '@/app/api/ai/variants/route';
import { __resetRateLimitBuckets } from '@/lib/rate-limit';

const req = (body: unknown): never => new Request('http://localhost/api/ai/variants', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
}) as never;

describe('varianti: voci corte e opzioni a lista', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __resetRateLimitBuckets();
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-test');
    runMessageMock.mockResolvedValue({ toolInput: { axes: [] } });
  });

  it('una opzione da 900.000 caratteri entra nel prompt tagliata a 80', async () => {
    const enorme = 'x'.repeat(900_000);
    const res = await POST(req({
      product: { name: 'Maglietta' },
      variantableFields: [{ key: 'k'.repeat(500), label: 'l'.repeat(500), type: 'select', options: [enorme, 'rosso'] }],
    }));
    expect(res.status).toBe(200);
    const contenuto = JSON.stringify(runMessageMock.mock.calls[0][0].messages);
    expect(contenuto.length).toBeLessThan(5_000);
    expect(contenuto).not.toContain('x'.repeat(81));
    expect(contenuto).not.toContain('k'.repeat(81));
    expect(contenuto).not.toContain('l'.repeat(81));
    expect(contenuto).toContain('rosso');
  });

  it('options come stringa: 400, non 500', async () => {
    // Senza la correzione la rotta lancia (in produzione il guscio la fa diventare 500).
    const stato = await POST(req({
      product: { name: 'Maglietta' },
      variantableFields: [{ key: 'colore', label: 'Colore', type: 'select', options: 'rosso' }],
    })).then((r) => r.status, () => 500);
    expect(stato).toBe(400);
    expect(runMessageMock).not.toHaveBeenCalled();
  });

  it('una lista di opzioni con elementi che non sono testo: 400, e il modello non si chiama', async () => {
    // Senza il controllo l'elenco passa, il modello si paga e poi la normalizzazione cade su 1 e null (500).
    runMessageMock.mockResolvedValue({ toolInput: { axes: [{ key: 'colore', values: ['rosso'] }] } });
    const stato = await POST(req({
      product: { name: 'Maglietta' },
      variantableFields: [{ key: 'colore', label: 'Colore', type: 'select', options: [1, null, 'rosso'] }],
    })).then((r) => r.status, () => 500);
    expect(stato).toBe(400);
    expect(runMessageMock).not.toHaveBeenCalled();
  });
});
