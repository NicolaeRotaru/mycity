/**
 * @vitest-environment jsdom
 */
/**
 * R07: in una chat con più di 500 messaggi la pagina deve leggere gli ULTIMI 500, in ordine
 * cronologico. Si monta la pagina vera, si prende la lettura dei messaggi che ha chiesto
 * (`queryFn`) e la si fa girare contro un database finto che rispetta order e limit: con 600
 * messaggi ci deve essere il più recente e l'ordine deve salire.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { monta } from './aiuti/monta-componente';
import { accendi, attendi } from './aiuti/schermo';

const globali = globalThis as Record<string, unknown>;
const CONVERSAZIONE = {
  id: 'c1', buyer_id: 'u1', seller_id: 'v1',
  buyer: { full_name: 'Marta Rossi', store_name: null },
  seller: { full_name: null, store_name: 'Pane Quotidiano' },
};
const TOTALE = 600;
const TUTTI = Array.from({ length: TOTALE }, (_, i) => ({
  id: `m${i + 1}`, conversation_id: 'c1', sender_id: 'u1', body: `messaggio ${i + 1}`,
  created_at: new Date(Date.UTC(2026, 10, 1, 8, 0, i)).toISOString(),
}));

afterEach(() => {
  globali.__UTENTE__ = undefined; globali.__DATI_QUERY__ = undefined;
  globali.__OPZIONI_QUERY__ = undefined; globali.__CLIENT_SUPABASE__ = undefined;
});

/** Un database finto che applica davvero order e limit alla tavola dei messaggi. */
function databaseFinto(richieste: { ascending?: boolean; limite?: number }[]) {
  return {
    from: () => {
      const r: { ascending?: boolean; limite?: number } = {};
      richieste.push(r);
      const c: Record<string, unknown> = {};
      c.select = () => c;
      c.eq = () => c;
      c.order = (_col: string, o?: { ascending?: boolean }) => { r.ascending = o?.ascending; return c; };
      c.limit = (n: number) => { r.limite = n; return c; };
      c.then = (ok: (v: unknown) => unknown) => {
        const ordinati = [...TUTTI].sort((a, b) => (r.ascending === false ? -1 : 1) * a.created_at.localeCompare(b.created_at));
        return Promise.resolve({ data: ordinati.slice(0, r.limite ?? ordinati.length), error: null }).then(ok);
      };
      return c;
    },
  };
}

describe('R07 · chat con più di 500 messaggi', () => {
  it('legge gli ultimi 500 e li mostra in ordine cronologico', async () => {
    const richieste: { ascending?: boolean; limite?: number }[] = [];
    const opzioni: { queryKey: unknown[]; queryFn?: () => Promise<{ id: string; created_at: string }[]> }[] = [];
    globali.__UTENTE__ = { id: 'u1' };
    globali.__OPZIONI_QUERY__ = opzioni;
    globali.__CLIENT_SUPABASE__ = databaseFinto(richieste);
    globali.__DATI_QUERY__ = (o: { queryKey: unknown[] }) =>
      o.queryKey.length === 2 && o.queryKey[0] === 'messages' ? [] : CONVERSAZIONE;
    const mod = await monta('app/messages/[id]/page.tsx');
    const s = accendi(mod.default, { params: { id: 'c1' } });
    await attendi();
    s.smonta();

    const lettura = opzioni.find((o) => o.queryKey.length === 2 && o.queryKey[0] === 'messages');
    expect(lettura?.queryFn, 'la pagina deve chiedere la lettura dei messaggi').toBeTypeOf('function');
    const letti = await lettura!.queryFn!();

    expect(letti).toHaveLength(500);
    expect(letti.at(-1)!.id, 'il messaggio più recente deve esserci').toBe(`m${TOTALE}`);
    expect(letti[0].id, 'il più vecchio letto è il 101°: i primi 100 restano fuori').toBe('m101');
    const date = letti.map((m) => m.created_at);
    expect(date, 'ordine cronologico, dal più vecchio al più nuovo').toEqual([...date].sort());
  }, 60000);
});
