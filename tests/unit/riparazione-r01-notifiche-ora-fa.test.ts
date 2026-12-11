import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatDate } from '@/lib/notifiche-aspetto';

// La campanella scriveva «1 ore fa» tra 60 e 119 minuti.
const ADESSO = new Date('2026-12-11T12:00:00.000Z');
const fa = (minuti: number) => new Date(ADESSO.getTime() - minuti * 60_000).toISOString();

describe('formatDate della campanella: singolare e plurale', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(ADESSO);
  });
  afterEach(() => vi.useRealTimers());

  it('70 minuti fa dice «1 ora fa»', () => {
    expect(formatDate(fa(70))).toBe('1 ora fa');
  });
  it('60 e 119 minuti fa dicono ancora «1 ora fa»', () => {
    expect(formatDate(fa(60))).toBe('1 ora fa');
    expect(formatDate(fa(119))).toBe('1 ora fa');
  });
  it('120 minuti e 5 ore fa usano il plurale', () => {
    expect(formatDate(fa(120))).toBe('2 ore fa');
    expect(formatDate(fa(300))).toBe('5 ore fa');
  });
  it('i minuti e «adesso» restano come prima', () => {
    expect(formatDate(fa(0))).toBe('adesso');
    expect(formatDate(fa(59))).toBe('59 min fa');
  });
});
