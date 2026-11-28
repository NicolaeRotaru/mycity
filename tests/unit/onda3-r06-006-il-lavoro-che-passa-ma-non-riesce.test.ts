import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { NextRequest } from 'next/server';

/**
 * Onda 3 · R06-006 — UN LAVORO A ORARIO CHE VA IN ERRORE A OGNI GIRO RISULTAVA VIVO.
 *
 * `withCronAuth` (lib/api/middleware.ts) scrive il battito anche quando il lavoro risponde con un
 * errore (giusto: passare non è riuscire), e il sorvegliante guardava solo il battito vecchio
 * (`lavoriFermi`). Così `riquadra-casse` con un 500 ogni notte, o `release-payouts` con un 503 che non
 * paga i compensi dei fattorini sui contanti, restavano verdi; con Sentry spento la riga d'errore
 * finiva solo nei log di Vercel.
 *
 * Ora il giro riuscito scrive anche la riga `<lavoro>:riuscito` (sulla stessa tabella, senza
 * migrazione), un giro in errore la crea solo se manca, e `lavoriInErrore` (lib/cron-health.ts) dice
 * quali lavori passano ma non riescono da oltre la loro soglia; il sorvegliante lo fa suonare.
 */

type Upsert = { riga: Record<string, unknown>; opzioni: Record<string, unknown> | undefined };
const { scritte, battiti } = vi.hoisted(() => ({
  scritte: [] as Upsert[],
  battiti: new Map<string, string>(),
}));

vi.mock('@/lib/supabase/server', () => ({
  getCurrentUser: vi.fn(),
  getServerSupabase: vi.fn(async () => ({ from: vi.fn() })),
  getAdminSupabase: vi.fn(() => ({
    from: () => ({
      upsert: async (riga: Record<string, unknown>, opzioni?: Record<string, unknown>) => {
        scritte.push({ riga, opzioni });
        const nome = String(riga.name);
        // Come ON CONFLICT DO NOTHING / DO UPDATE.
        if (!(opzioni?.ignoreDuplicates && battiti.has(nome))) battiti.set(nome, String(riga.last_run_at));
        return { error: null };
      },
    }),
  })),
}));
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));

import { withCronAuth } from '@/lib/api/middleware';
import { lavoriFermi, lavoriInErrore, nomeDelGiroRiuscito, CRON_MAX_STALENESS_MIN } from '@/lib/cron-health';

const richiesta = (lavoro: string) => ({
  headers: new Headers({ authorization: 'Bearer segreto-di-prova' }),
  nextUrl: { pathname: `/api/cron/${lavoro}` },
  url: `http://localhost/api/cron/${lavoro}`,
}) as unknown as NextRequest;

const giro = (lavoro: string, status: number) => withCronAuth(async () => ({ status, headers: new Headers() }) as never)(richiesta(lavoro));

beforeEach(() => {
  scritte.length = 0;
  battiti.clear();
  process.env.CRON_SECRET = 'segreto-di-prova';
});

describe('Onda 3 · R06-006 — il giro riuscito ha la sua riga', () => {
  it('risposta 200: battito e riga del riuscito, tutti e due aggiornati', async () => {
    await giro('riquadra-casse', 200);
    expect(battiti.has('riquadra-casse')).toBe(true);
    expect(battiti.get(nomeDelGiroRiuscito('riquadra-casse')), 'il giro riuscito non lascia nessun segno').toBe(battiti.get('riquadra-casse'));
  });

  it('risposta 500: il battito sì, il riuscito resta quello vecchio (si crea solo se manca)', async () => {
    battiti.set(nomeDelGiroRiuscito('riquadra-casse'), '2026-11-20T02:00:00.000Z');
    await giro('riquadra-casse', 500);
    expect(battiti.has('riquadra-casse')).toBe(true);
    expect(battiti.get(nomeDelGiroRiuscito('riquadra-casse')), 'un giro in errore non può contare come riuscito').toBe('2026-11-20T02:00:00.000Z');
    // Senza la riga, un giro in errore la crea: è l'inizio dell'osservazione.
    await giro('release-payouts', 503);
    expect(battiti.has(nomeDelGiroRiuscito('release-payouts'))).toBe(true);
  });
});

describe('Onda 3 · R06-006 — lavoriInErrore', () => {
  const adesso = Date.parse('2026-11-28T12:00:00.000Z');
  const fa = (min: number) => new Date(adesso - min * 60_000).toISOString();

  it('passa ogni 15 minuti ma non riesce da 3 ore: in errore; riesce: niente', () => {
    const inErrore = lavoriInErrore([
      { name: 'release-payouts', last_run_at: fa(5) },
      { name: nomeDelGiroRiuscito('release-payouts'), last_run_at: fa(180) },
      { name: 'send-emails', last_run_at: fa(5) },
      { name: nomeDelGiroRiuscito('send-emails'), last_run_at: fa(5) },
    ], adesso);
    expect(inErrore.map((c) => c.name)).toEqual(['release-payouts']);
    expect(inErrore[0].senzaRiuscireMin).toBe(180);
  });

  it('dentro la soglia non suona; un lavoro fermo lo dice lavoriFermi, non due allarmi', () => {
    expect(lavoriInErrore([
      { name: 'release-payouts', last_run_at: fa(5) },
      { name: nomeDelGiroRiuscito('release-payouts'), last_run_at: fa(60) },
    ], adesso)).toEqual([]);
    expect(lavoriInErrore([
      { name: 'release-payouts', last_run_at: fa(500) },
      { name: nomeDelGiroRiuscito('release-payouts'), last_run_at: fa(900) },
    ], adesso)).toEqual([]);
  });

  it('le righe del riuscito non cambiano «da quando esiste il sistema» di lavoriFermi', () => {
    const tutti = Object.keys(CRON_MAX_STALENESS_MIN).map((name) => ({ name, last_run_at: fa(1) }));
    const conVecchio = [...tutti, { name: nomeDelGiroRiuscito('riquadra-casse'), last_run_at: fa(60 * 24 * 30) }];
    expect(lavoriFermi(conVecchio, adesso)).toEqual([]);
  });
});
