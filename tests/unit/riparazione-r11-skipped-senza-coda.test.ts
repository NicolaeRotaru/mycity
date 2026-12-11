import { describe, it, expect } from 'vitest';
import { segnaLaCodaSeLaPostaESpenta } from '@/lib/stripe/webhook/posta-non-partita';

describe('R11-010 · un esito skipped senza inCoda non diventa «inCoda: true»', () => {
  it('skipped senza inCoda (niente tentato in coda): resta senza inCoda', () => {
    const esito = { ok: false as const, skipped: true as const, reason: 'RESEND_API_KEY non configurata' };
    const r = segnaLaCodaSeLaPostaESpenta(esito, 'negozio@example.com');
    expect(r).not.toHaveProperty('inCoda');
    expect((r as { inCoda?: boolean }).inCoda).not.toBe(true);
  });

  it('skipped con inCoda scritto dal client: comanda il client (vero e falso)', () => {
    const si = segnaLaCodaSeLaPostaESpenta({ ok: false, skipped: true, reason: 'x', inCoda: true }, 'a@b.it');
    const no = segnaLaCodaSeLaPostaESpenta({ ok: false, skipped: true, reason: 'x', inCoda: false }, 'a@b.it');
    expect(si.inCoda).toBe(true);
    expect(no.inCoda).toBe(false);
  });
});
