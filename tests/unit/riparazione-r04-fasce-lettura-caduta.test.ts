import { describe, expect, it } from 'vitest';
import {
  leggiSimili,
  leggiSponsorizzati,
  leggiSpessoCompratiInsieme,
  leggiTendenze,
  leggiVistiDiRecente,
  type LettoreConFunzioni,
} from '@/lib/queries/fasce-prodotti';

const ERRORE = { code: '57014', message: 'statement timeout' };

/** Un finto supabase dove ogni lettura risponde con l'errore: la catena di filtri torna sempre su se stessa. */
function chePerdeLeLetture(rpcRiuscita = false): LettoreConFunzioni {
  const risposta = { data: null, error: ERRORE };
  const q: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'neq', 'in', 'lte', 'gte', 'order', 'limit']) q[m] = () => q;
  q.then = (ok: (v: unknown) => unknown) => ok(risposta);
  return {
    from: () => q,
    rpc: async () => (rpcRiuscita ? { data: [{ product_id: 'p1', view_count: 5 }], error: null } : risposta),
  } as unknown as LettoreConFunzioni;
}

describe('una fascia non sparisce in silenzio quando la lettura cade', () => {
  it('tendenze: la funzione delle visite cade', async () => {
    await expect(leggiTendenze(chePerdeLeLetture())).rejects.toBeTruthy();
  });
  it('tendenze: la lettura dei prodotti cade', async () => {
    await expect(leggiTendenze(chePerdeLeLetture(true))).rejects.toBeTruthy();
  });
  it('simili', async () => {
    await expect(leggiSimili(chePerdeLeLetture(), { productId: 'p', categoryId: 'c', sellerId: 's' })).rejects.toBeTruthy();
  });
  it('sponsorizzati', async () => {
    await expect(leggiSponsorizzati(chePerdeLeLetture(), { placement: 'home', oggi: '2026-12-11' })).rejects.toBeTruthy();
  });
  it('spesso comprati insieme', async () => {
    await expect(leggiSpessoCompratiInsieme(chePerdeLeLetture(), { productId: 'p', sellerId: 's' })).rejects.toBeTruthy();
  });
  it('ultimi visti', async () => {
    await expect(leggiVistiDiRecente(chePerdeLeLetture(), { userId: 'u' })).rejects.toBeTruthy();
  });
  it('una lettura riuscita ma vuota resta vuota', async () => {
    const q: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'neq', 'in', 'lte', 'gte', 'order', 'limit']) q[m] = () => q;
    q.then = (ok: (v: unknown) => unknown) => ok({ data: [], error: null });
    const supa = { from: () => q, rpc: async () => ({ data: [], error: null }) } as unknown as LettoreConFunzioni;
    expect(await leggiTendenze(supa)).toEqual([]);
    expect(await leggiSpessoCompratiInsieme(supa, { productId: 'p', sellerId: 's' })).toEqual([]);
  });
});
