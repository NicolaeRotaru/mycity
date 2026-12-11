import { describe, it, expect, vi, afterEach } from 'vitest';

// Il database risponde alla prima domanda (categories) e si blocca sulle altre due (battiti e foto dei prodotti).
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: (tabella: string) => {
      if (tabella === 'categories') return { select: () => ({ limit: () => Promise.resolve({ error: null }) }) };
      const appesa = new Promise(() => {});
      return {
        select: () => Object.assign(appesa, { eq: () => ({ not: () => ({ limit: () => appesa }) }) }),
      };
    },
  }),
}));

import { GET } from '@/app/api/health/route';

afterEach(() => { vi.useRealTimers(); });

describe('/api/health: ogni lettura ha il suo tetto', () => {
  it('con battiti e foto appesi la rotta risponde comunque entro pochi secondi', async () => {
    vi.useFakeTimers();
    let risposta: Response | null = null;
    const p = GET(new Request('https://mycity.test/api/health', { headers: { 'x-forwarded-for': '203.0.113.77' } })).then((r) => { risposta = r; });
    await vi.advanceTimersByTimeAsync(3000);
    await vi.advanceTimersByTimeAsync(3000);
    void p;
    expect(risposta).not.toBeNull();
    expect([200, 503]).toContain(risposta!.status);
  });
});
