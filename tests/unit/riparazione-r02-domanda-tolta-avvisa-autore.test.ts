import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * R02-006 — Chi ha scritto una domanda sotto un prodotto, tolta dopo una segnalazione accolta,
 * riceve la decisione, la motivazione e come contestarla (DSA art. 17). Prima l'esito arrivava
 * solo a chi aveva segnalato: il terzo canale c'era solo per prodotto e negozio.
 *
 * Database finto in memoria (nessuna rete): restituisce gli errori invece di sollevarli, come
 * il client vero. L'email è finta.
 */

type Riga = Record<string, unknown>;
const db = {
  segnalazione: null as Riga | null,
  tabelle: {} as Record<string, Record<string, Riga>>,
  notifiche: [] as Riga[],
  notificaRifiutataPer: null as string | null,
  email: [] as Riga[],
};

function finto() {
  return {
    from: (tabella: string) => {
      const filtri: Record<string, unknown> = {};
      const q: Record<string, unknown> = {};
      q.select = () => q;
      q.eq = (colonna: string, valore: unknown) => { filtri[colonna] = valore; return q; };
      q.maybeSingle = async () => ({
        data: tabella === 'segnalazioni' ? db.segnalazione : db.tabelle[tabella]?.[String(filtri.id)] ?? null,
        error: null,
      });
      q.insert = async (r: Riga) => {
        if (tabella === 'notifications') {
          if (r.user_id === db.notificaRifiutataPer) return { error: { message: 'violates check constraint' } };
          db.notifiche.push(r);
        }
        return { error: null };
      };
      // La memoria dei canali (audit_logs) letta con .select().eq().eq().eq(): vuota.
      q.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) =>
        Promise.resolve({ data: [], error: null }).then(ok, ko);
      return q;
    },
  };
}

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/email/client', () => ({
  sendEmail: async (m: Riga) => { db.email.push(m); return { ok: true, id: 'finta' }; },
}));
vi.mock('@/lib/api/middleware', () => ({
  withAdminAuth: (handler: (ctx: { user: { id: string }; req: Request }) => unknown) =>
    (req: Request) => handler({ user: { id: 'admin-1' }, req }),
}));
vi.mock('@/lib/supabase/server', () => ({
  getServerSupabase: () => ({}),
  getAdminSupabase: () => finto(),
}));

import { comunicaEsito } from '@/app/api/segnalazioni/esito/comunica';
import { PATCH } from '@/app/api/segnalazioni/route';
import { COME_CONTESTARE } from '@/lib/admin/segnalazioni-testi';

const ID = '00000000-0000-4000-8000-000000000042';
const DOMANDA = 'dom-1';
const MOTIVAZIONE = 'La domanda contiene un insulto rivolto al negozio e viola i Termini.';

function segnalazione(r: Partial<Riga> = {}): Riga {
  return {
    id: ID, tipo: 'domanda', oggetto_id: DOMANDA, motivo: 'odio_o_molestie',
    segnalante_id: 'chi-segnala', email_contatto: 'chi@segnala.it',
    stato: 'accolta', esito_motivato: MOTIVAZIONE, ...r,
  };
}

describe('R02-006 · chi ha scritto la domanda tolta riceve motivo e come contestare', () => {
  beforeEach(() => {
    db.notifiche.length = 0;
    db.email.length = 0;
    db.notificaRifiutataPer = null;
    db.segnalazione = segnalazione();
    db.tabelle = {
      product_questions: { [DOMANDA]: { author_id: 'autrice-1', product_id: 'prod-9', is_public: false } },
    };
  });

  it('domanda accolta: la notifica arriva all autrice, con la motivazione e la via per contestare', async () => {
    const r = await comunicaEsito(finto(), ID);
    expect(r).toMatchObject({ ok: true, segnalanteNotifica: 'inviata', autore: 'inviata' });
    const allAutrice = db.notifiche.filter((n) => n.user_id === 'autrice-1');
    expect(allAutrice).toHaveLength(1);
    expect(String(allAutrice[0].body)).toContain(MOTIVAZIONE);
    expect(String(allAutrice[0].body)).toContain(COME_CONTESTARE);
    expect(allAutrice[0].link).toBe('/product/prod-9');
    expect(allAutrice[0].category).toBe('system');
    // A chi ha segnalato arriva come prima; il venditore del prodotto non c'entra.
    expect(db.notifiche.map((n) => n.user_id).sort()).toEqual(['autrice-1', 'chi-segnala']);
  });

  it('domanda respinta: resta online e all autrice non si dice niente', async () => {
    db.segnalazione = segnalazione({ stato: 'respinta' });
    const r = await comunicaEsito(finto(), ID);
    expect(r).toMatchObject({ ok: true, autore: 'non_previsto' });
    expect(db.notifiche.map((n) => n.user_id)).toEqual(['chi-segnala']);
  });

  it('domanda già cancellata da chi l aveva scritta: nessuno da avvisare, non è un guasto', async () => {
    db.tabelle = { product_questions: {} };
    expect(await comunicaEsito(finto(), ID)).toMatchObject({ ok: true, autore: 'nessun_recapito' });
  });

  it('anche una recensione di un negozio tolta avvisa chi l ha scritta', async () => {
    db.segnalazione = segnalazione({ tipo: 'recensione', oggetto_id: 'rec-1', motivo: 'ingannevole' });
    db.tabelle = { reviews: {}, store_reviews: { 'rec-1': { user_id: 'cliente-7', store_id: 'neg-3' } } };
    const r = await comunicaEsito(finto(), ID);
    expect(r).toMatchObject({ ok: true, autore: 'inviata' });
    const n = db.notifiche.find((x) => x.user_id === 'cliente-7');
    expect(String(n?.body)).toContain(MOTIVAZIONE);
    expect(n?.link).toBe('/store/neg-3');
  });

  it('PATCH: se l avviso all autrice non parte, la rotta risponde 502 e lo nomina', async () => {
    db.notificaRifiutataPer = 'autrice-1';
    const res = await (PATCH as unknown as (r: Request) => Promise<Response>)(new Request('http://x/api/segnalazioni', {
      method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: ID }),
    }));
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ ok: false, autore: 'fallita' });
  });
});
