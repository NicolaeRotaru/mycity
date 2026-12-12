import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * La pagina dello stato smetteva di aspettare database e pagamenti dopo 3,5 secondi, ma le loro
 * chiamate restavano aperte (e il timer mai cancellato). Adesso la lettura del database riceve un
 * segnale che scatta allo scadere, Stripe un tempo per richiesta e nessun ritentativo, e quando il
 * controllo finisce non resta nessun timer. Orologio finto.
 */

const stato = vi.hoisted(() => ({
  segnaleDb: undefined as AbortSignal | undefined,
  opzioniStripe: undefined as Record<string, unknown> | undefined,
  dbLento: true,
  stripeLento: true,
}));

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ unstable_cache: <T,>(fn: T) => fn }));
vi.mock('@/lib/logger', () => ({ logger: { warn: () => {}, error: () => {}, info: () => {}, debug: () => {} } }));
vi.mock('@/lib/stripe/client', () => ({
  isStripeConfigured: () => true,
  getStripe: () => ({
    balance: {
      retrieve: (_p: unknown, opzioni: Record<string, unknown>) => {
        stato.opzioniStripe = opzioni;
        return stato.stripeLento ? new Promise(() => {}) : Promise.resolve({});
      },
    },
  }),
}));
vi.mock('@/lib/supabase/anonimo', () => ({
  creaClientAnonimo: () => ({
    from: () => ({
      select: () => ({
        limit: () => ({
          abortSignal: (segnale: AbortSignal) => {
            stato.segnaleDb = segnale;
            return stato.dbLento ? new Promise(() => {}) : Promise.resolve({ error: null });
          },
        }),
      }),
    }),
  }),
}));

beforeEach(() => {
  stato.segnaleDb = undefined;
  stato.opzioniStripe = undefined;
  stato.dbLento = true;
  stato.stripeLento = true;
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://progetto.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'chiave-anonima');
  vi.stubEnv('RESEND_API_KEY', '');
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
  vi.useFakeTimers();
  vi.resetModules();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

type Salute = { services: Array<{ id: string; status: string }> };
/** Il modulo si carica prima (a orologio finto l'import vero non avanza): `giro` parte poi in un colpo. */
async function preparaGiro(): Promise<() => Promise<Salute>> {
  const { getSystemHealth } = await import('@/lib/health/checks');
  return getSystemHealth as unknown as () => Promise<Salute>;
}

describe('stato servizi: le chiamate lente si chiudono davvero', () => {
  it('il database lento: dopo 3,5 secondi il segnale della lettura scatta e la riga e «giu»', async () => {
    const giro = await preparaGiro();
    const p = giro();
    await vi.advanceTimersByTimeAsync(0);
    expect(stato.segnaleDb, 'la lettura deve ricevere un segnale di annullamento').toBeDefined();
    expect(stato.segnaleDb!.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(3600);
    expect(stato.segnaleDb!.aborted).toBe(true);
    const salute = await p;
    expect(salute.services.find((s) => s.id === 'db')?.status).toBe('outage');
    expect(salute.services.find((s) => s.id === 'payments')?.status).toBe('outage');
  });

  it('Stripe: tempo per richiesta entro i 3,5 secondi e nessun ritentativo', async () => {
    const giro = await preparaGiro();
    const p = giro();
    await vi.advanceTimersByTimeAsync(3600);
    await p;
    expect(stato.opzioniStripe?.timeout, 'senza un tempo per richiesta Stripe resta appeso fino a 10 secondi').toBeLessThanOrEqual(3500);
    expect(stato.opzioniStripe?.timeout).toBeGreaterThan(0);
    expect(stato.opzioniStripe?.maxNetworkRetries).toBe(0);
  });

  it('se tutto risponde subito non resta nessun timer in sospeso', async () => {
    stato.dbLento = false;
    stato.stripeLento = false;
    const salute = await (await preparaGiro())();
    expect(salute.services.find((s) => s.id === 'db')?.status).toBe('operational');
    expect(salute.services.find((s) => s.id === 'payments')?.status).toBe('operational');
    expect(vi.getTimerCount(), 'il timer dei 3,5 secondi va cancellato').toBe(0);
  });
});
