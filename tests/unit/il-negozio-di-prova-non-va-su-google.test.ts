/**
 * 11/12/2026 — IL NEGOZIO DI PROVA NON VA SU GOOGLE.
 *
 * La vista pubblica dei negozi elencava tre negozi (database, 11/12): Pane Quotidiano, SDG Agenzia e
 * «PROVA - Raquel Cafè». La mappa del sito escludeva solo un id che nel database non c'era più, quindi
 * il negozio di prova finiva fra gli indirizzi mandati a Google. Questa prova diventa rossa se torna.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const PANE_QUOTIDIANO = { id: 'c0b240c0-2a86-4218-9d0f-5154f08ff929', created_at: null, store_name: 'Pane Quotidiano' };
const SDG_AGENZIA = { id: '11111111-1111-1111-1111-5d9000000001', created_at: null, store_name: 'SDG Agenzia' };
const NEGOZIO_DI_PROVA = { id: 'ffb27af9-ad17-42a5-8215-a7ad3dfe0224', created_at: null, store_name: 'PROVA - Raquel Cafè' };

const PRODOTTI = [
  { id: 'prodotto-pane-1', created_at: '2026-12-01', seller_id: PANE_QUOTIDIANO.id, category_id: null },
  { id: 'prodotto-sdg-1', created_at: '2026-12-01', seller_id: SDG_AGENZIA.id, category_id: null },
];

/** Un client finto: ogni metodo della catena restituisce se stesso, e l'`await` consegna le righe. */
function clientFinto() {
  return {
    from(tabella: string) {
      let da = 0;
      let a = 999;
      let venditori: string[] | null = null;
      const catena = {
        select: () => catena,
        order: () => catena,
        eq: () => catena,
        limit: () => catena,
        in: (_colonna: string, valori: string[]) => {
          venditori = valori;
          return catena;
        },
        range: (inizio: number, fine: number) => {
          da = inizio;
          a = fine;
          return catena;
        },
        then(ok: (r: unknown) => unknown, ko?: (e: unknown) => unknown) {
          let righe: unknown[] = [];
          if (tabella === 'seller_public_profiles') righe = [PANE_QUOTIDIANO, SDG_AGENZIA, NEGOZIO_DI_PROVA];
          if (tabella === 'products') righe = PRODOTTI.filter((p) => !venditori || venditori.includes(p.seller_id));
          return Promise.resolve({ data: righe.slice(da, a + 1), error: null }).then(ok, ko);
        },
      };
      return catena;
    },
  };
}

vi.mock('@/lib/supabase/anonimo', () => ({ creaClientAnonimo: () => clientFinto() }));
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));

import sitemap from '@/app/sitemap';
import { eNegozioDiProva, togliNegoziDiProva } from '@/lib/negozi-di-prova';

describe('la mappa del sito per Google', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://finto.supabase.co');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'chiave-finta');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://esempio.mycity.test');
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  it('non elenca il negozio di prova, ma elenca Pane Quotidiano e SDG Agenzia', async () => {
    const indirizzi = (await sitemap()).map((r) => r.url);
    expect(indirizzi.some((u) => u.includes(NEGOZIO_DI_PROVA.id))).toBe(false);
    expect(indirizzi).toContain(`https://esempio.mycity.test/store/${PANE_QUOTIDIANO.id}`);
    expect(indirizzi).toContain(`https://esempio.mycity.test/store/${SDG_AGENZIA.id}`);
    expect(indirizzi).toContain('https://esempio.mycity.test/product/prodotto-pane-1');
  });
});

describe('la regola unica dei negozi di prova', () => {
  it('riconosce il negozio di prova dal nome e dall\'id', () => {
    expect(eNegozioDiProva({ id: 'un-altro-id', store_name: 'PROVA - Raquel Cafè' })).toBe(true);
    expect(eNegozioDiProva({ id: NEGOZIO_DI_PROVA.id, store_name: null })).toBe(true);
    expect(eNegozioDiProva({ id: '44444444-4444-4444-4444-aaaaaaaa0001', store_name: null })).toBe(true);
  });

  it('non scambia i negozi veri per negozi di prova', () => {
    expect(eNegozioDiProva(PANE_QUOTIDIANO)).toBe(false);
    expect(eNegozioDiProva({ id: 'x', store_name: 'Provola e Formaggi' })).toBe(false);
    expect(eNegozioDiProva(SDG_AGENZIA)).toBe(false);
    expect(eNegozioDiProva(null)).toBe(false);
  });

  it('toglie solo i negozi di prova e tiene l\'ordine', () => {
    expect(togliNegoziDiProva([PANE_QUOTIDIANO, NEGOZIO_DI_PROVA, SDG_AGENZIA])).toEqual([PANE_QUOTIDIANO, SDG_AGENZIA]);
  });
});
