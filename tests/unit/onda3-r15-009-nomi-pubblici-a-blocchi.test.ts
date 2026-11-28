import { describe, it, expect, vi } from 'vitest';

/**
 * onda3 R15-009 — I NOMI PUBBLICI SI LEGGONO A BLOCCHI.
 *
 * `fetchNomiPubblici` (e il suo ripiego su `profiles`) chiedeva tutti gli id con un solo `.in`: gli
 * id vanno nell'indirizzo, circa 37 caratteri l'uno, e oltre ~216 autori diversi PostgREST risponde
 * 414. La risposta era letta come un errore qualunque e le firme restavano tutte generiche. Qui il
 * finto risponde 414 a un `.in` con più di cento id, come farebbe un indirizzo troppo lungo.
 */

vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));

import { fetchNomiPubblici } from '@/lib/queries/seller-public-profiles';
import { DIMENSIONE_BLOCCO } from '@/lib/supabase/blocchi';

const URI_TROPPO_LUNGA = { code: '414', message: 'URI Too Long' };
const VISTA_ASSENTE = { code: 'PGRST205', message: "Could not find the table 'public.nomi_pubblici' in the schema cache" };

/** 250 autori, ognuno col suo nome. */
const AUTORI = Array.from({ length: 250 }, (_, i) => ({ id: `u-${String(i).padStart(3, '0')}`, full_name: `Nome${i} Cognome${i}` }));

function database(vista: 'c-e' | 'manca') {
  const richieste: Array<{ tabella: string; id: number }> = [];
  const from = (tabella: string) => {
    let ids: string[] = [];
    const q: Record<string, unknown> = {};
    q.select = () => q;
    q.in = (_colonna: string, valori: string[]) => { ids = valori; return q; };
    q.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => {
      richieste.push({ tabella, id: ids.length });
      let risposta: { data: unknown; error: unknown };
      // La vista che non c'è risponde «non trovata» a qualunque lunghezza: così il ripiego si prova davvero.
      if (tabella === 'nomi_pubblici' && vista === 'manca') risposta = { data: null, error: VISTA_ASSENTE };
      else if (ids.length > DIMENSIONE_BLOCCO) risposta = { data: null, error: URI_TROPPO_LUNGA };
      else if (tabella === 'nomi_pubblici') {
        risposta = { data: AUTORI.filter((a) => ids.includes(a.id)).map((a) => ({ id: a.id, nome: a.full_name })), error: null };
      } else if (tabella === 'profiles') {
        risposta = { data: AUTORI.filter((a) => ids.includes(a.id)), error: null };
      } else risposta = { data: [], error: null };
      return Promise.resolve(risposta).then(ok, ko);
    };
    return q;
  };
  return { client: { from }, richieste };
}

describe('onda3 R15-009 · i nomi pubblici di tanti autori', () => {
  it('IL CASO CHE ROMPEVA — 250 autori: tutti i nomi arrivano, nessuna richiesta oltre i cento id', async () => {
    const { client, richieste } = database('c-e');
    const nomi = await fetchNomiPubblici(client, AUTORI.map((a) => a.id));
    expect(nomi.size, 'con un solo .in da 250 id la risposta è 414 e i nomi sono zero').toBe(250);
    expect(nomi.get('u-249')).toBe('Nome249');
    expect(richieste.every((r) => r.id <= DIMENSIONE_BLOCCO)).toBe(true);
    expect(richieste.filter((r) => r.tabella === 'nomi_pubblici')).toHaveLength(3);
  });

  it('IL CASO CHE ROMPEVA — il ripiego su profiles (vista non ancora creata) legge anche lui a blocchi', async () => {
    const { client, richieste } = database('manca');
    const nomi = await fetchNomiPubblici(client, AUTORI.map((a) => a.id));
    expect(nomi.size, 'il ripiego con un solo .in da 250 id riceve 414').toBe(250);
    expect(richieste.filter((r) => r.tabella === 'profiles').every((r) => r.id <= DIMENSIONE_BLOCCO)).toBe(true);
  });

  it('controprova: pochi autori, una richiesta sola, solo il nome di battesimo', async () => {
    const { client, richieste } = database('c-e');
    const nomi = await fetchNomiPubblici(client, ['u-001', 'u-002', 'u-001', null]);
    expect([...nomi.entries()]).toEqual([['u-001', 'Nome1'], ['u-002', 'Nome2']]);
    expect(richieste).toHaveLength(1);
  });
});
