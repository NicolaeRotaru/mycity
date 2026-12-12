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

afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

describe('/api/health: ogni lettura ha il suo tetto', () => {
  it('con battiti e foto appesi la rotta risponde comunque entro pochi secondi', async () => {
    // Con le vitali presenti l'unico 503 possibile sparisce: deve uscire 200, coi battiti «non letti».
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://progetto.supabase.test');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'chiave-anonima-di-prova');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'chiave-di-servizio-di-prova');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://mycity.test');
    vi.useFakeTimers();
    let risposta: Response | null = null;
    const p = GET(new Request('https://mycity.test/api/health', { headers: { 'x-forwarded-for': '203.0.113.77' } })).then((r) => { risposta = r; });
    await vi.advanceTimersByTimeAsync(3000);
    await vi.advanceTimersByTimeAsync(3000);
    void p;
    expect(risposta).not.toBeNull();
    expect(risposta!.status).toBe(200);
    const corpo = (await risposta!.json()) as { cron?: { stato?: string }; checks?: { cron?: { stato?: string } } };
    expect((corpo.cron ?? corpo.checks?.cron)?.stato).toBe('non_letti');
  });
});
