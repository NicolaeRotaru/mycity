import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { NextRequest } from 'next/server';

/**
 * R03-015 — Tre allarmi del sorvegliante (cancellazione account non eseguita, mittente fuori dominio,
 * sorvegliante incompleto) valgono l'attesa di un giorno, non quella di sei ore: nello stesso giorno
 * tornavano quattro volte (01:30, 07:45, 14:00, 20:15). L'orologio è finto; il registro dell'attesa è
 * quello del finto database (tests/unit/_onda3-r16-finto-sorvegliante.ts).
 */
const guasto = vi.hoisted(() => ({ tabelle: new Set<string>() }));

vi.mock('@/lib/api/middleware', () => ({ withCronAuth: (g: (r: unknown) => unknown) => (r: unknown) => g(r) }));
vi.mock('@/lib/supabase/server', async () => {
  const { fintoSupabase, tabella } = await import('./_onda3-r16-finto-sorvegliante');
  return {
    getAdminSupabase: () => ({
      ...fintoSupabase(),
      from: (t: string) => {
        if (!guasto.tabelle.has(t)) return tabella(t);
        // Una lettura che cade: ogni catena risponde con un errore.
        const caduta: Record<string, unknown> = new Proxy({}, {
          get: (_x, k) => (k === 'then'
            ? (ok: (v: unknown) => unknown) => Promise.resolve({ data: null, error: { message: 'lettura caduta' }, count: null }).then(ok)
            : () => caduta),
        });
        return caduta;
      },
    }),
  };
});
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true, id: 'finta' })) }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));

import { POST as sorvegliante } from '@/app/api/cron/operational-alerts/route';
import { riempi } from './_onda3-r16-finto-sorvegliante';

type Corpo = { details?: Array<{ key: string; type: string }>; fresh?: number };
async function giro(): Promise<Corpo> {
  const res = await sorvegliante({ url: 'http://localhost/api/cron/operational-alerts', headers: new Headers() } as unknown as NextRequest);
  return (await res.json()) as Corpo;
}

const PARTENZA = Date.parse('2026-12-04T01:30:00.000Z');
const alle = (ore: number) => vi.setSystemTime(new Date(PARTENZA + ore * 3_600_000));

const salvato = { ...process.env };
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  alle(0);
  guasto.tabelle.clear();
  process.env.SUPPORT_EMAIL = 'allarmi@mycity.test';
  process.env.NEXT_PUBLIC_APP_URL = 'https://mycity.test';
  process.env.LAVORI_A_ORARIO = 'accesi';
});
afterEach(() => {
  vi.useRealTimers();
  process.env = { ...salvato };
});

/** Quante volte l'allarme è «fresco» (da mandare) in sei giri a 6, 12, 18 ore dal primo e a 25 ore. */
async function volteCheSuona(tipo: string): Promise<number[]> {
  const orari = [0, 6.5, 13, 19.5, 25.5];
  const esiti: number[] = [];
  for (const o of orari) {
    alle(o);
    const corpo = await giro();
    const presente = (corpo.details ?? []).some((d) => d.type === tipo);
    esiti.push(presente && (corpo.fresh ?? 0) > 0 ? 1 : 0);
  }
  return esiti;
}

describe('R03-015 — un solo avviso al giorno', () => {
  it('cancellazione account non eseguita: suona al primo giro e poi dopo un giorno, non ogni sei ore', async () => {
    riempi({
      profiles: [{ id: 'admin-1', role: 'admin' }, { id: 'u-1', role: 'customer', deletion_requested_at: '2026-11-14T10:00:00.000Z' }],
      orders: [],
    });
    expect(await volteCheSuona('CANCELLAZIONE_NON_ESEGUITA')).toEqual([1, 0, 0, 0, 1]);
  });

  it('mittente fuori dominio: suona al primo giro e poi dopo un giorno', async () => {
    process.env.RESEND_FROM = 'MyCity <no-reply@mycity.it>';
    riempi({ profiles: [{ id: 'admin-1', role: 'admin' }], orders: [] });
    expect(await volteCheSuona('MITTENTE_FUORI_DOMINIO')).toEqual([1, 0, 0, 0, 1]);
  });

  it('sorvegliante incompleto: suona al primo giro e poi dopo un giorno', async () => {
    guasto.tabelle.add('cod_reconciliations');
    riempi({ profiles: [{ id: 'admin-1', role: 'admin' }], orders: [] });
    expect(await volteCheSuona('SORVEGLIANTE_INCOMPLETO')).toEqual([1, 0, 0, 0, 1]);
  });
});
