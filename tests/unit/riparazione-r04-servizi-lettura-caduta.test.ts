import { describe, expect, it } from 'vitest';
import { leggiServizi } from '@/lib/products/servizio';

/** Un finto supabase: ogni richiesta risponde col blocco che gli tocca, a seconda degli id. */
function finto(rispondi: (ids: string[]) => { data: unknown; error: unknown }) {
  return {
    from: () => ({
      select: () => ({
        in: (_c: string, ids: string[]) => ({ eq: async () => rispondi(ids) }),
      }),
    }),
  };
}

const ids = Array.from({ length: 150 }, (_, i) => `p${i}`);

describe('la lettura dei servizi che cade su un blocco', () => {
  it('non restituisce una mappa a metà: dice che la lettura non è riuscita', async () => {
    const supa = finto((blocco) =>
      blocco.includes('p0')
        ? { data: [{ id: 'p3', durata_minuti: 30, dove_servizio: 'sede' }], error: null }
        : { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } },
    );
    await expect(leggiServizi(supa, ids)).rejects.toBeTruthy();
  });

  it('con tutti i blocchi letti la mappa è completa', async () => {
    const supa = finto((blocco) => ({ data: blocco.filter((i) => i === 'p3' || i === 'p120').map((id) => ({ id, durata_minuti: 30, dove_servizio: null })), error: null }));
    const mappa = await leggiServizi(supa, ids);
    expect([...mappa.keys()].sort()).toEqual(['p120', 'p3']);
  });

  it('prima della 999g (colonna che manca) resta «nessun servizio»', async () => {
    const supa = finto(() => ({ data: null, error: { code: '42703', message: 'column products.tipo does not exist' } }));
    expect((await leggiServizi(supa, ids)).size).toBe(0);
  });
});
