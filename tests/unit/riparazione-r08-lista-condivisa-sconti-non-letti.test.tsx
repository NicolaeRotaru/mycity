/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, afterEach } from 'vitest';
import { monta } from './aiuti/monta-componente';
import { accendi, attendi } from './aiuti/schermo';

/**
 * R08-010 — Se la lettura degli sconti cade, la lista condivisa lo dice (il prezzo mostrato resta
 * quello pieno, può cambiare in cassa). Con gli sconti letti, nessun avviso.
 */

const globali = globalThis as Record<string, unknown>;
const STRUDEL = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
const prodotto = { id: STRUDEL, name: 'Strudel', price: 12, images: null, status: 'available', stock: null, seller_id: 'neg', has_variants: false };

function database(rpc: (nome: string) => { data: unknown; error: unknown }) {
  const catena = (tavola: string) => {
    const c: Record<string, unknown> = {};
    for (const k of ['select', 'eq', 'order', 'limit', 'in']) c[k] = () => c;
    c.then = (ok: (v: unknown) => unknown) =>
      Promise.resolve({
        data: tavola === 'seller_public_profiles' ? [{ id: 'neg', store_name: 'Forno', is_approved: true }] : [prodotto],
        error: null,
      }).then(ok);
    return c;
  };
  return { from: catena, rpc: async (nome: string) => rpc(nome) };
}

async function apri() {
  globali.__QUERY_FINTA__ = `cart=${STRUDEL}:1`;
  const mod = await monta('app/shared-cart/page.tsx');
  const s = accendi(mod.default, {});
  for (let i = 0; i < 6; i++) await attendi();
  return s;
}

describe('R08-010 · la lista condivisa non tace gli sconti non letti', () => {
  afterEach(() => {
    globali.__CLIENT_SUPABASE__ = undefined;
    globali.__QUERY_FINTA__ = undefined;
  });

  it('lettura degli sconti caduta: avviso visibile, la lista resta', async () => {
    globali.__CLIENT_SUPABASE__ = database(() => ({ data: null, error: { message: 'timeout' } }));
    const s = await apri();
    const t = s.radice.textContent ?? '';
    expect(t).toContain('Strudel');
    expect(t, 'prezzo pieno mostrato senza dire che le offerte non si sono lette').toMatch(/offerte attive/);
    expect(s.radice.querySelector('[role="alert"]')).not.toBeNull();
    s.smonta();
  });

  it('controprova: sconti letti, nessun avviso', async () => {
    globali.__CLIENT_SUPABASE__ = database(() => ({ data: [{ product_id: STRUDEL, discount_percent: 15 }], error: null }));
    const s = await apri();
    const t = s.radice.textContent ?? '';
    expect(t).toContain('Strudel');
    expect(t).not.toMatch(/offerte attive/);
    s.smonta();
  });
});
