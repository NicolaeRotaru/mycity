import { describe, it, expect, beforeEach } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { sbloccaInContanti } from '@/lib/agenzia/abbonamento-contanti';

/**
 * ONDA 3 · R11-003 — DUE FASCE DIVERSE PREMUTE NELLO STESSO ISTANTE: IL SECONDO «SÌ» NON È UN GUASTO.
 *
 * Due «Sì» insieme sullo stesso negozio, uno col Base e uno col Premium: tutti e due leggono «nessuna riga»,
 * il primo scrive la sua, il secondo trova l'indice unico della 999 (23505). Prima, se la fascia dell'altro
 * era diversa, rispondeva «guasto» e l'agente leggeva «la pagina NON si è sbloccata» su una pagina sbloccata.
 * Casi (dato → atteso):
 *  · 23505 con l'altra riga in un'altra fascia → `cambiata` (dall'altra a questa), una riga sola, canone giusto;
 *  · 23505 con l'altra riga nella stessa fascia → `gia-sbloccata`, come prima;
 *  · la riga fermata da Nicola fra la lettura e il cambio → la scrittura condizionata non la riscrive: guasto
 *    detto, la riga resta fermata.
 */

type Riga = Record<string, unknown>;
const db = { abbonamenti_servizi: [] as Riga[], site_settings: [] as Riga[] };
const ganci = { primaDellInserimento: null as null | (() => void), primaDelCambio: null as null | (() => void) };

/** Finto Supabase in memoria, con l'indice unico della 999 (una riga in contanti in corso per negozio). */
function finto(): SupabaseClient {
  return {
    from(tabella: keyof typeof db) {
      const filtri: ((r: Riga) => boolean)[] = [];
      let op: 'select' | 'update' | 'insert' = 'select';
      let valori: Riga = {};
      const righe = () => db[tabella].filter((r) => filtri.every((f) => f(r)));
      const esegui = () => {
        if (op === 'insert') {
          ganci.primaDellInserimento?.();
          const doppia = db.abbonamenti_servizi.some((r) => r.seller_id === valori.seller_id && r.origine === 'contanti' && ['active', 'past_due'].includes(String(r.stato)));
          if (doppia) return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "abbonamenti_servizi_un_contanti_in_corso"' } };
          db[tabella].push({ id: `r${db[tabella].length + 1}`, ...valori });
          return { data: null, error: null };
        }
        if (op === 'update') {
          ganci.primaDelCambio?.();
          const prese = righe();
          prese.forEach((r) => Object.assign(r, valori));
          return { data: prese.map((r) => ({ id: r.id })), error: null };
        }
        return { data: righe(), error: null };
      };
      const q = {
        select: () => q,
        insert: (v: Riga) => { op = 'insert'; valori = v; return Promise.resolve(esegui()); },
        update: (v: Riga) => { op = 'update'; valori = v; return q; },
        eq: (k: string, v: unknown) => { filtri.push((r) => r[k] === v); return q; },
        in: (k: string, v: unknown[]) => { filtri.push((r) => v.includes(r[k])); return q; },
        limit: () => q,
        maybeSingle: async () => { const e = esegui(); return { data: (e.data as Riga[] | null)?.[0] ?? null, error: e.error }; },
        then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(esegui()).then(ok, ko),
      };
      return q;
    },
  } as unknown as SupabaseClient;
}

const NEGOZIO = 'negozio-r11';
const inCorso = () => db.abbonamenti_servizi.filter((r) => r.seller_id === NEGOZIO && ['active', 'past_due'].includes(String(r.stato)));
/** L'altra pressione scrive la sua riga fra la lettura e l'inserimento di questa. */
const laltraScrive = (fascia: string) => () => {
  if (!db.abbonamenti_servizi.some((r) => r.id === 'altra')) db.abbonamenti_servizi.push({ id: 'altra', seller_id: NEGOZIO, fascia, canone_centesimi: 30_000, stato: 'active', origine: 'contanti' });
};

beforeEach(() => {
  db.abbonamenti_servizi = [];
  db.site_settings = [];
  ganci.primaDellInserimento = null;
  ganci.primaDelCambio = null;
});

describe('R11-003 — due «Sì» insieme con fasce diverse', () => {
  it('il secondo porta la pagina alla sua fascia invece di rispondere guasto', async () => {
    ganci.primaDellInserimento = laltraScrive('base');
    expect(await sbloccaInContanti(finto(), NEGOZIO, 'premium')).toEqual({ esito: 'cambiata', fascia: 'premium', da: 'base' });
    expect(inCorso()).toHaveLength(1);
    expect(inCorso()[0]).toMatchObject({ id: 'altra', fascia: 'premium', canone_centesimi: 90_000 });
  });

  it('con la stessa fascia resta «già sbloccata»', async () => {
    ganci.primaDellInserimento = laltraScrive('business');
    expect(await sbloccaInContanti(finto(), NEGOZIO, 'business')).toEqual({ esito: 'gia-sbloccata', fascia: 'business' });
    expect(inCorso()).toHaveLength(1);
  });

  it('se Nicola la ferma fra la lettura e il cambio, la riga fermata non si riscrive', async () => {
    db.abbonamenti_servizi = [{ id: 'c1', seller_id: NEGOZIO, fascia: 'base', canone_centesimi: 30_000, stato: 'active', origine: 'contanti' }];
    ganci.primaDelCambio = () => { db.abbonamenti_servizi[0].stato = 'canceled'; };
    const esito = await sbloccaInContanti(finto(), NEGOZIO, 'premium');
    expect(esito.esito).toBe('guasto');
    expect(db.abbonamenti_servizi[0]).toMatchObject({ stato: 'canceled', fascia: 'base' });
  });
});
