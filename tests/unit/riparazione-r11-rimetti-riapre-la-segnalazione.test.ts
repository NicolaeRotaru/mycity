import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * R11 — «Rimetti visibile» su una recensione nascosta da una segnalazione accolta.
 *
 * Prima la rotta rimetteva online la recensione e basta: la segnalazione restava «accolta»
 * (il contenuto è stato rimosso) mentre la recensione era di nuovo pubblica. Adesso le
 * segnalazioni accolte di quella recensione tornano «in esame», senza data di decisione, e lo
 * staff registra la decisione nuova. Se quella scrittura cade, la risposta lo dice.
 *
 * Il database finto applica davvero i filtri (eq / is) sulle righe in memoria.
 */
type Riga = Record<string, unknown>;
const db = vi.hoisted(() => ({
  tabelle: {} as Record<string, Riga[]>,
  segnalazioniGiu: false,
}));

vi.mock('@/lib/api/middleware', () => ({
  withAdminAuth: (h: (c: { user: { id: string }; req: Request }) => unknown) => (req: Request) => h({ user: { id: 'staff-1' }, req }),
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/audit', () => ({ writeAudit: async () => {} }));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: (tabella: string) => {
      const filtri: Array<(r: Riga) => boolean> = [];
      let patch: Riga | null = null;
      let inserita = false;
      const q: Record<string, unknown> = {};
      const esito = () => {
        if (inserita) return { data: null, error: null };
        if (patch && tabella === 'segnalazioni' && db.segnalazioniGiu) return { data: null, error: { message: 'giù' } };
        const trovate = (db.tabelle[tabella] ?? []).filter((r) => filtri.every((f) => f(r)));
        if (patch) for (const r of trovate) Object.assign(r, patch);
        return { data: trovate.map((r) => ({ ...r })), error: null };
      };
      q.select = () => q;
      q.eq = (c: string, v: unknown) => { filtri.push((r) => r[c] === v); return q; };
      q.is = (c: string, v: unknown) => { filtri.push((r) => (r[c] ?? null) === v); return q; };
      q.update = (p: Riga) => { patch = p; return q; };
      q.insert = () => { inserita = true; return q; };
      q.maybeSingle = async () => { const e = esito(); return { data: (e.data as Riga[] | null)?.[0] ?? null, error: e.error }; };
      q.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(esito()).then(ok, ko);
      return q;
    },
  }),
}));

import { POST as accogli } from '@/app/api/admin/segnalazioni/accogli/route';

const SEGN = '00000000-0000-4000-8000-000000000042';
const SEGN_DOPPIA = '00000000-0000-4000-8000-000000000043';
const SEGN_RESPINTA = '00000000-0000-4000-8000-000000000044';
const SEGN_ALTRA = '00000000-0000-4000-8000-000000000045';
const REC = '00000000-0000-4000-8000-0000000000bb';
const REC_ALTRA = '00000000-0000-4000-8000-0000000000cc';
const DECISA = '2026-12-05T09:00:00.000Z';

const chiama = (extra: Riga = {}) =>
  (accogli as unknown as (r: Request) => Promise<Response>)(new Request('http://x/api/admin/segnalazioni/accogli', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: SEGN, ...extra }),
  }));
const segnalazione = (id: string) => db.tabelle.segnalazioni.find((s) => s.id === id)!;

beforeEach(() => {
  db.segnalazioniGiu = false;
  db.tabelle = {
    segnalazioni: [
      { id: SEGN, tipo: 'recensione', oggetto_id: REC, stato: 'accolta', deciso_at: DECISA, deciso_da: 'staff-0', esito_motivato: 'Recensione scritta da chi non ha comprato.' },
      // Una seconda segnalazione della stessa recensione, accolta anche lei.
      { id: SEGN_DOPPIA, tipo: 'recensione', oggetto_id: REC, stato: 'accolta', deciso_at: DECISA, deciso_da: 'staff-0', esito_motivato: 'Stessa recensione, stessa decisione.' },
      // Una respinta della stessa recensione e un'accolta di un'altra recensione: non si toccano.
      { id: SEGN_RESPINTA, tipo: 'recensione', oggetto_id: REC, stato: 'respinta', deciso_at: DECISA, deciso_da: 'staff-0', esito_motivato: 'Non viola le regole.' },
      { id: SEGN_ALTRA, tipo: 'recensione', oggetto_id: REC_ALTRA, stato: 'accolta', deciso_at: DECISA, deciso_da: 'staff-0', esito_motivato: 'Altra recensione.' },
    ],
    reviews: [
      { id: REC, user_id: 'autore-1', product_id: 'p1', nascosta_il: '2026-12-05T08:59:00.000Z', nascosta_da: 'staff-0', motivo_nascosta: 'x' },
      { id: REC_ALTRA, user_id: 'autore-2', product_id: 'p2', nascosta_il: '2026-12-05T08:59:00.000Z', nascosta_da: 'staff-0', motivo_nascosta: 'y' },
    ],
    store_reviews: [],
    notifications: [],
  };
});

describe('R11 · «rimetti» riporta in esame le segnalazioni accolte della recensione', () => {
  it('la recensione torna visibile e le segnalazioni accolte tornano «in esame», senza data di decisione', async () => {
    const res = await chiama({ azione: 'rimetti' });
    expect(res.status).toBe(200);
    expect(db.tabelle.reviews[0].nascosta_il).toBeNull();
    for (const id of [SEGN, SEGN_DOPPIA]) {
      expect(segnalazione(id)).toMatchObject({ stato: 'in_esame', deciso_at: null, deciso_da: 'staff-1' });
    }
    const corpo = (await res.json()) as { segnalazioniRiaperte?: boolean };
    expect(corpo.segnalazioniRiaperte).toBe(true);
  });

  it('una respinta della stessa recensione e le segnalazioni di altre recensioni restano come sono', async () => {
    await chiama({ azione: 'rimetti' });
    expect(segnalazione(SEGN_RESPINTA)).toMatchObject({ stato: 'respinta', deciso_at: DECISA });
    expect(segnalazione(SEGN_ALTRA)).toMatchObject({ stato: 'accolta', deciso_at: DECISA });
    expect(db.tabelle.reviews[1].nascosta_il).not.toBeNull();
  });

  it('«togli» non cambia lo stato delle segnalazioni (lo registra la pagina dopo)', async () => {
    db.tabelle.reviews[0].nascosta_il = null;
    segnalazione(SEGN).stato = 'ricevuta';
    const res = await chiama();
    expect(res.status).toBe(200);
    expect(segnalazione(SEGN).stato).toBe('ricevuta');
    expect(segnalazione(SEGN_DOPPIA).stato).toBe('accolta');
  });

  it('se la scrittura delle segnalazioni cade, la risposta lo dice (la recensione è già visibile)', async () => {
    db.segnalazioniGiu = true;
    const res = await chiama({ azione: 'rimetti' });
    expect(res.status).toBe(200);
    expect(db.tabelle.reviews[0].nascosta_il).toBeNull();
    const corpo = (await res.json()) as { segnalazioniRiaperte?: boolean };
    expect(corpo.segnalazioniRiaperte).toBe(false);
  });
});
