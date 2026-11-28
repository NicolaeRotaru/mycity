import { describe, it, expect, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';

vi.mock('@/lib/supabase/client', () => ({ supabase: {} }));
import { erroreNelCoupon, erroreNelValoreDelCoupon, validateCoupon } from '@/lib/coupons';

/**
 * 28/11/2026 (onda3, cucitura B) — COLL-R07-010: IL CARRELLO E LA CASSA DICONO LA STESSA COSA DI UN CODICE.
 *
 * Il collaudo: un codice vecchio, PERCENT 10 con la spesa minima a -1 (scritto prima dei paletti), il
 * carrello lo applica (`check_coupon` guarda solo il valore) e la cassa lo rifiutava («Codice non
 * valido»: `validateCoupon` usava la regola intera del modulo dell'amministrazione). Adesso la cassa
 * guarda quello che guarda il carrello, il valore; il modulo dell'amministrazione resta severo.
 * Un codice che darebbe uno sconto sbagliato (150%, 0 €) resta rifiutato da tutti e due.
 */

const ULTIMA_CHECK_COUPON = (() => {
  const file = readdirSync('migrations').filter((f) => f.endsWith('.sql')).sort();
  const conLaFunzione = file.filter((f) => /CREATE OR REPLACE FUNCTION public\.check_coupon\b/.test(readFileSync(`migrations/${f}`, 'utf8')));
  const testo = readFileSync(`migrations/${conLaFunzione[conLaFunzione.length - 1]}`, 'utf8');
  return testo.slice(testo.search(/CREATE OR REPLACE FUNCTION public\.check_coupon\b/));
})();

const clienteCon = (riga: Record<string, unknown>) => ({
  from: () => {
    const q: Record<string, unknown> = {};
    for (const m of ['select', 'eq']) q[m] = () => q;
    q.maybeSingle = async () => ({ data: riga, error: null });
    return q;
  },
});
const codice = (campi: Record<string, unknown>) => ({
  id: 'c1', code: 'VECCHIO10', type: 'PERCENT', value: 10, min_subtotal: 0, max_uses: null, uses_count: 0,
  expires_at: null, first_order_only: false, active: true, description: null, ...campi,
});
const cassa = (campi: Record<string, unknown>, spesa = 20) =>
  validateCoupon('VECCHIO10', spesa, 'u1', clienteCon(codice(campi)) as never);

describe('onda3 cucitura COLL-R07-010 · carrello e cassa sullo stesso codice vecchio', () => {
  it('il caso del collaudo: spesa minima -1, la cassa lo applica come il carrello (10% di 20 € = 2 €)', async () => {
    expect(await cassa({ min_subtotal: -1 })).toMatchObject({ ok: true, discount: 2 });
  });

  it('«spedizione gratuita» col valore negativo: il valore non conta, la cassa la applica come il carrello', async () => {
    expect(await cassa({ type: 'FREE_SHIPPING', value: -1 })).toMatchObject({ ok: true, discount: 0, freeShipping: true });
  });

  it('usi massimi a zero: «Codice esaurito», la stessa frase del carrello', async () => {
    expect(await cassa({ max_uses: 0 })).toEqual({ ok: false, reason: 'Codice esaurito' });
  });

  it('un valore che darebbe uno sconto sbagliato resta rifiutato: 150%, 0 €, -5 €', async () => {
    expect(await cassa({ value: 150 })).toEqual({ ok: false, reason: 'Codice non valido' });
    expect(await cassa({ value: 0 })).toEqual({ ok: false, reason: 'Codice non valido' });
    expect(await cassa({ type: 'FIXED', value: 0 })).toEqual({ ok: false, reason: 'Codice non valido' });
    expect(await cassa({ type: 'FIXED', value: -5 })).toEqual({ ok: false, reason: 'Codice non valido' });
  });

  it('la regola della cassa è quella di check_coupon: solo il valore di PERCENT e FIXED', () => {
    // Le due righe del carrello (l'ultima migrazione che riscrive check_coupon).
    expect(ULTIMA_CHECK_COUPON).toMatch(/c\.type = 'PERCENT' AND NOT \(c\.value > 0 AND c\.value <= 100\)/);
    expect(ULTIMA_CHECK_COUPON).toMatch(/c\.type = 'FIXED' AND NOT \(c\.value > 0\)/);
    expect(ULTIMA_CHECK_COUPON).not.toMatch(/c\.min_subtotal < 0|c\.max_uses < 1/);
    expect(erroreNelValoreDelCoupon({ type: 'PERCENT', value: 150 })).not.toBeNull();
    expect(erroreNelValoreDelCoupon({ type: 'FIXED', value: 0 })).not.toBeNull();
    expect(erroreNelValoreDelCoupon({ type: 'FREE_SHIPPING', value: -1 })).toBeNull();
  });

  it('il modulo dell’amministrazione resta severo: una spesa minima negativa non si salva', () => {
    expect(erroreNelCoupon({ type: 'PERCENT', value: 10, min_subtotal: -1 })).toMatch(/spesa minima/);
    expect(erroreNelCoupon({ type: 'PERCENT', value: 10, max_uses: 0 })).toMatch(/usi massimi/);
    expect(erroreNelCoupon({ type: 'FREE_SHIPPING', value: -1 })).toMatch(/negativo/);
  });
});
