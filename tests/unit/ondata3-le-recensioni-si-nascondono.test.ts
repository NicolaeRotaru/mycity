import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Ondata 3 (03/12/2026) — LE RECENSIONI SI NASCONDONO, NON SI CANCELLANO.
 *
 * Prima: «Accogli» su una recensione rispondeva 409 («da qui si tolgono solo i prodotti»), una
 * recensione si poteva solo cancellare, e l'esito «rimosso» partiva solo se la riga non esisteva
 * più. Adesso la recensione accolta resta nel database con nascosta_il, nascosta_da e il motivo,
 * l'autore è avvisato, lo staff la può rimettere visibile, e le letture col client di servizio
 * (riassunto delle recensioni) non la mostrano più. Senza la colonna nuova (migrazione 999zo non
 * ancora applicata) niente si rompe: si legge come prima e «Nascondi» dice cosa manca.
 *
 * Il database finto qui sotto applica davvero i filtri (eq / is) sulle righe in memoria e risponde
 * 42703 a ogni domanda che nomina le colonne nuove quando `db.senzaColonna` è acceso.
 */

type Riga = Record<string, unknown>;
const db = vi.hoisted(() => ({
  tabelle: {} as Record<string, Riga[]>,
  operazioni: [] as Array<{ tabella: string; op: string; dati?: unknown }>,
  senzaColonna: false,
}));
const ai = vi.hoisted(() => ({ prompt: '' }));
const comunicate = vi.hoisted(() => [] as string[]);

vi.mock('@/lib/api/middleware', () => {
  const passa = (handler: (ctx: { user: { id: string }; req: Request }) => unknown) =>
    (req: Request) => handler({ user: { id: 'utente-1' }, req });
  return { withAdminAuth: passa, withSellerAuth: passa };
});
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/audit', () => ({ writeAudit: async () => {} }));
vi.mock('@/lib/email/client', () => ({ sendEmail: async () => ({ ok: true }) }));
vi.mock('@/lib/rate-limit', () => ({ rateLimitAsync: async () => ({ allowed: true }), getClientIp: () => '1.1.1.1' }));
vi.mock('@/app/api/segnalazioni/esito/comunica', () => ({
  MOTIVAZIONE_MINIMA: 20,
  comunicaEsito: async (_a: unknown, id: string) => {
    comunicate.push(id);
    return { ok: true, segnalanteEmail: 'inviata', segnalanteNotifica: 'nessun_recapito', venditore: 'non_previsto' };
  },
}));
vi.mock('@/lib/funzioni-al-lancio', async (orig) => ({ ...(await orig<Record<string, unknown>>()), AI_NEGOZI_ACCESA: true }));
vi.mock('@/lib/env', async (orig) => {
  const m = await orig<{ env: Record<string, unknown> }>();
  return { ...m, env: { ...m.env, anthropicKey: () => 'chiave-finta' } };
});
vi.mock('@/lib/ai/client', () => ({ MODELS: {}, AiConfigError: class extends Error {} }));
vi.mock('@/lib/ai/run', () => ({
  AiCallError: class extends Error {},
  mapAiError: () => new Response(null, { status: 502 }),
  runMessage: async (args: unknown) => { ai.prompt = JSON.stringify(args); throw new Error('fermo qui'); },
}));

const NUOVE = /nascosta_il|nascosta_da|motivo_nascosta/;
vi.mock('@/lib/supabase/server', () => ({
  getServerSupabase: () => ({}),
  getAdminSupabase: () => ({
    from: (tabella: string) => {
      const filtri: Array<(r: Riga) => boolean> = [];
      let colonne = '';
      let patch: Riga | null = null;
      let inserita: unknown = null;
      let nominaNuove = false;
      const q: Record<string, unknown> = {};
      const righe = () => (db.tabelle[tabella] ?? []).filter((r) => filtri.every((f) => f(r)));
      const esito = (): { data: unknown; error: unknown } => {
        if (db.senzaColonna && nominaNuove) {
          return { data: null, error: { code: '42703', message: `column ${tabella}.nascosta_il does not exist` } };
        }
        if (inserita) {
          db.operazioni.push({ tabella, op: 'insert', dati: inserita });
          return { data: null, error: null };
        }
        const trovate = righe();
        if (patch) {
          db.operazioni.push({ tabella, op: 'update', dati: patch });
          for (const r of trovate) Object.assign(r, patch);
        }
        return { data: trovate.map((r) => ({ ...r })), error: null };
      };
      q.select = (c?: string) => { colonne = c ?? ''; if (NUOVE.test(colonne)) nominaNuove = true; return q; };
      q.eq = (c: string, v: unknown) => { filtri.push((r) => r[c] === v); return q; };
      q.is = (c: string, v: unknown) => { if (NUOVE.test(c)) nominaNuove = true; filtri.push((r) => (r[c] ?? null) === v); return q; };
      q.order = () => q;
      q.limit = () => q;
      q.update = (p: Riga) => { patch = p; if (Object.keys(p).some((k) => NUOVE.test(k))) nominaNuove = true; return q; };
      q.insert = (p: unknown) => { inserita = p; return q; };
      q.delete = () => { db.operazioni.push({ tabella, op: 'delete' }); return q; };
      q.maybeSingle = async () => { const e = esito(); return { data: (e.data as Riga[] | null)?.[0] ?? null, error: e.error }; };
      q.single = q.maybeSingle;
      q.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(esito()).then(ok, ko);
      return q;
    },
  }),
}));

import { POST as accogli } from '@/app/api/admin/segnalazioni/accogli/route';
import { PATCH as comunica } from '@/app/api/segnalazioni/route';
import { POST as riassunto } from '@/app/api/ai/reviews-summary/route';

const SEGNALAZIONE = '00000000-0000-4000-8000-000000000042';
const RECENSIONE = '00000000-0000-4000-8000-0000000000bb';
const PRODOTTO = '00000000-0000-4000-8000-0000000000aa';
const AUTORE = '00000000-0000-4000-8000-0000000000cc';

const chiama = (fn: unknown, url: string, method: string, body: unknown) =>
  (fn as (r: Request) => Promise<Response>)(new Request(url, {
    method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }));
const accogliRecensione = (extra: Riga = {}) =>
  chiama(accogli, 'http://x/api/admin/segnalazioni/accogli', 'POST', { id: SEGNALAZIONE, ...extra });

function recensioneDiProdotto(extra: Riga = {}): Riga {
  return { id: RECENSIONE, user_id: AUTORE, product_id: PRODOTTO, rating: 1, comment: 'Recensione falsa da togliere', nascosta_il: null, ...extra };
}

beforeEach(() => {
  db.operazioni.length = 0;
  db.senzaColonna = false;
  comunicate.length = 0;
  ai.prompt = '';
  db.tabelle = {
    segnalazioni: [{ id: SEGNALAZIONE, tipo: 'recensione', oggetto_id: RECENSIONE, stato: 'accolta' }],
    reviews: [recensioneDiProdotto()],
    store_reviews: [],
    notifications: [],
    products: [{ id: PRODOTTO, name: 'Torta', seller_id: 'utente-1' }],
  };
});

describe('ondata 3 · «Accogli» su una recensione la nasconde', () => {
  it('la recensione resta nel database con nascosta_il, nascosta_da e il motivo; l autore è avvisato', async () => {
    const res = await accogliRecensione({ motivo: 'Scritta da chi non ha mai comprato' });
    expect(res.status).toBe(200);
    const riga = db.tabelle.reviews[0];
    expect(riga.id).toBe(RECENSIONE);
    expect(typeof riga.nascosta_il).toBe('string');
    expect(riga.nascosta_da).toBe('utente-1');
    expect(riga.motivo_nascosta).toBe('Scritta da chi non ha mai comprato');
    const notifiche = db.operazioni.filter((o) => o.tabella === 'notifications' && o.op === 'insert');
    expect(notifiche).toHaveLength(1);
    expect(notifiche[0].dati).toMatchObject({ user_id: AUTORE, link: `/product/${PRODOTTO}` });
    expect(db.operazioni.some((o) => o.op === 'delete')).toBe(false);
  });

  it('rimessa visibile: nascosta_il torna nullo e la recensione torna', async () => {
    db.tabelle.reviews = [recensioneDiProdotto({ nascosta_il: '2026-12-03T01:00:00Z', nascosta_da: 'utente-1', motivo_nascosta: 'x' })];
    const res = await accogliRecensione({ azione: 'rimetti' });
    expect(res.status).toBe(200);
    expect(db.tabelle.reviews[0]).toMatchObject({ nascosta_il: null, nascosta_da: null, motivo_nascosta: null });
  });

  it('una recensione di un negozio si nasconde nella sua tabella', async () => {
    db.tabelle.reviews = [];
    db.tabelle.store_reviews = [{ id: RECENSIONE, user_id: AUTORE, store_id: 'negozio-1', rating: 1, nascosta_il: null }];
    const res = await accogliRecensione();
    expect(res.status).toBe(200);
    expect(typeof db.tabelle.store_reviews[0].nascosta_il).toBe('string');
  });

  it('senza la colonna nuova non si nasconde niente e la risposta dice che serve la modifica al database', async () => {
    db.senzaColonna = true;
    const res = await accogliRecensione();
    expect(res.status).toBe(409);
    const corpo = (await res.json()) as { error: { message: string } };
    expect(corpo.error.message).toMatch(/modifica al database/);
    expect(db.operazioni.some((o) => o.tabella === 'notifications')).toBe(false);
  });
});

describe('ondata 3 · l esito «rimosso» parte quando la recensione è nascosta', () => {
  const patch = () => chiama(comunica, 'http://x/api/segnalazioni', 'PATCH', { id: SEGNALAZIONE });

  it('recensione nascosta (la riga resta): l esito parte', async () => {
    db.tabelle.reviews = [recensioneDiProdotto({ nascosta_il: '2026-12-03T01:00:00Z' })];
    const res = await patch();
    expect(res.status).toBe(200);
    expect(comunicate).toEqual([SEGNALAZIONE]);
  });

  it('recensione ancora visibile: l esito non parte', async () => {
    const res = await patch();
    expect(res.status).toBe(409);
    expect(comunicate).toEqual([]);
  });

  it('senza la colonna nuova vale la regola di prima: la riga c è, quindi è pubblicata', async () => {
    db.senzaColonna = true;
    const res = await patch();
    expect(res.status).toBe(409);
    expect(comunicate).toEqual([]);
  });
});

describe('ondata 3 · il riassunto delle recensioni (client di servizio) salta le nascoste', () => {
  const chiedi = async () => {
    try { await chiama(riassunto, 'http://x/api/ai/reviews-summary', 'POST', { productId: PRODOTTO }); } catch { /* l AI finta si ferma */ }
  };

  it('la recensione nascosta non arriva al riassunto, quella visibile sì', async () => {
    db.tabelle.reviews = [
      recensioneDiProdotto({ nascosta_il: '2026-12-03T01:00:00Z', comment: 'TESTO-NASCOSTO' }),
      recensioneDiProdotto({ id: 'r2', comment: 'TESTO-VISIBILE' }),
    ];
    await chiedi();
    expect(ai.prompt).toContain('TESTO-VISIBILE');
    expect(ai.prompt).not.toContain('TESTO-NASCOSTO');
  });

  it('senza la colonna nuova il riassunto legge le recensioni come prima, senza errore', async () => {
    db.senzaColonna = true;
    db.tabelle.reviews = [recensioneDiProdotto({ id: 'r2', comment: 'TESTO-VISIBILE' })];
    await chiedi();
    expect(ai.prompt).toContain('TESTO-VISIBILE');
  });
});
