/**
 * R05-003 — la mezzanotte di «oggi» nel cruscotto è quella di Roma, non quella
 * del dispositivo. Orologio finto e fuso del processo diverso da Roma.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { leggiCruscottoOggi } from '@/lib/queries/cruscotto-oggi';

function finto(gte: Array<[string, unknown]>): SupabaseClient {
  const catena: object = new Proxy(function () {}, {
    get(_t, prop) {
      if (prop === 'then') {
        return (ok: (v: unknown) => unknown) => ok({ data: [], count: 0, error: null });
      }
      if (prop === 'gte') {
        return (col: string, val: unknown) => {
          gte.push([col, val]);
          return catena;
        };
      }
      return () => catena;
    },
  });
  return { from: () => catena } as unknown as SupabaseClient;
}

const fusoOriginale = process.env.TZ;
afterEach(() => {
  process.env.TZ = fusoOriginale;
  if (fusoOriginale === undefined) delete process.env.TZ;
  vi.useRealTimers();
});

describe('R05-003 inizio giornata del cruscotto a Roma', () => {
  it.each(['UTC', 'America/Los_Angeles', 'Asia/Tokyo'])(
    'con il telefono in %s, alle 00:30 di Roma «oggi» comincia a mezzanotte di Roma',
    async (tz) => {
      process.env.TZ = tz;
      vi.useFakeTimers();
      // 23:30 UTC del 14/7 = 01:30 del 15/7 a Roma (CEST, +2)
      vi.setSystemTime(new Date('2026-07-14T23:30:00Z'));
      const gte: Array<[string, unknown]> = [];
      await leggiCruscottoOggi(finto(gte), new Date());
      const inizi = gte.filter(([c]) => c === 'created_at').map(([, v]) => v);
      expect(inizi).toContain('2026-07-14T22:00:00.000Z');
    },
  );

  it('d’inverno (CET, +1) a cavallo della mezzanotte', async () => {
    process.env.TZ = 'Asia/Tokyo';
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-10T23:30:00Z')); // 00:30 dell'11 a Roma
    const gte: Array<[string, unknown]> = [];
    await leggiCruscottoOggi(finto(gte), new Date());
    expect(gte.map(([, v]) => v)).toContain('2026-12-10T23:00:00.000Z');
  });
});
