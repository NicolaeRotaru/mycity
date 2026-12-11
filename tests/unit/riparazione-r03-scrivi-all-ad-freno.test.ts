import { describe, it, expect, vi, beforeEach } from 'vitest';

const stato = vi.hoisted(() => ({ aperte: 0, conteggio: 0, max: 8 }));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ in: () => ({ limit: async () => ({ data: Array.from({ length: stato.aperte }, (_, i) => ({ id: String(i) })), error: null }) }) }) }),
      insert: () => ({ select: () => ({ single: async () => ({ data: { id: 'n1', stato: 'da_fare', creata_il: '2026-12-11T09:00:00Z' }, error: null }) }) }),
    }),
  }),
}));
vi.mock('@/lib/rate-limit', () => ({
  rateLimitAsync: vi.fn(async () => { stato.conteggio += 1; return { allowed: stato.conteggio <= stato.max, retryAfterSec: 60 }; }),
  getClientIp: () => '1.2.3.4',
}));
// Il finto involucro conta anche lui, come il vero withSellerAuthRateLimit: prima del gestore.
vi.mock('@/lib/api/middleware', () => {
  const avvolgi = (g: (c: Record<string, unknown>) => unknown) => (req: Request) => g({ req, user: { id: 'negozio-1' }, profile: { role: 'seller', is_approved: true } });
  return {
    withSellerAuth: avvolgi,
    withSellerAuthRateLimit: (_o: unknown, g: (c: Record<string, unknown>) => unknown) => async (req: Request) => {
      const { rateLimitAsync } = await import('@/lib/rate-limit');
      await rateLimitAsync({ key: 'x', max: 8, windowMs: 1 });
      return avvolgi(g)(req);
    },
  };
});

const { POST } = await import('@/app/api/seller/scrivi-all-ad/route');
const manda = (testo: string) => (POST as unknown as (r: Request) => Promise<Response>)(
  new Request('http://localhost/api/seller/scrivi-all-ad', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ testo }) }),
);

describe('scrivi all’AD: il freno conta solo gli invii accettati', () => {
  beforeEach(() => { stato.aperte = 0; stato.conteggio = 0; });

  it('un testo troppo corto non consuma un invio', async () => {
    expect((await manda('a')).status).toBe(400);
    expect(stato.conteggio).toBe(0);
  });

  it('il «hai già richieste aperte» non consuma un invio', async () => {
    stato.aperte = 50;
    expect((await manda('Cambia la foto del mio forno, per favore')).status).toBe(409);
    expect(stato.conteggio).toBe(0);
  });

  it('un invio accettato ne consuma uno solo, e dopo il tetto risponde 429', async () => {
    expect((await manda('Cambia la foto del mio forno, per favore')).status).toBe(201);
    expect(stato.conteggio).toBe(1);
    stato.conteggio = 8;
    expect((await manda('Cambia la foto del mio forno, per favore')).status).toBe(429);
  });
});
