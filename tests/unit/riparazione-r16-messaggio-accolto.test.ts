import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * R16-001 — UN MESSAGGIO SEGNALATO SI PUÒ ACCOGLIERE: SI NASCONDE, NON SI CANCELLA.
 *
 * Prima la rotta «accogli» rispondeva 409 a ogni messaggio («da qui si tolgono solo i prodotti e
 * le recensioni») e l'esito «rimosso» non partiva mai. Adesso il messaggio si nasconde con
 * nascosto_il, nascosto_da e il motivo (serve la migrazione: senza le colonne lo si dice con 409),
 * e l'esito parte solo quando il messaggio non è più visibile nella chat.
 */

type Riga = Record<string, unknown>;
type Voce = { tabella: string; colonne: string; patch: Riga | null; filtri: Array<[string, unknown]> };

const ADMIN = 'aaaaaaaa-0000-4000-8000-000000000001';
const SEGNALAZIONE = '00000000-0000-4000-8000-000000000016';
const MESSAGGIO = '00000000-0000-4000-8000-0000000000a1';
const ADESSO = new Date('2026-12-05T10:00:00.000Z');

const db = vi.hoisted(() => ({
  segnalazione: null as Record<string, unknown> | null,
  messaggi: [] as Array<Record<string, unknown>>,
  senzaColonna: false,
  cade: false,
  scritture: [] as Array<{ tabella: string; colonne: string; patch: Record<string, unknown> | null; filtri: Array<[string, unknown]> }>,
}));
const comunicate = vi.hoisted(() => [] as string[]);

vi.mock('@/lib/api/middleware', () => ({
  withAdminAuth: (h: (c: { user: { id: string }; req: Request }) => unknown) =>
    (req: Request) => h({ user: { id: 'aaaaaaaa-0000-4000-8000-000000000001' }, req }),
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/audit', () => ({ writeAudit: async () => {} }));
vi.mock('@/app/api/segnalazioni/esito/comunica', () => ({
  MOTIVAZIONE_MINIMA: 20,
  comunicaEsito: async (_a: unknown, id: string) => {
    comunicate.push(id);
    return { ok: true, segnalanteEmail: 'inviata', segnalanteNotifica: 'nessun_recapito', venditore: 'non_previsto' };
  },
}));
vi.mock('@/lib/supabase/server', () => ({
  getServerSupabase: () => ({}),
  getAdminSupabase: () => ({
    from: (tabella: string) => {
      const voce: Voce = { tabella, colonne: '', patch: null, filtri: [] };
      const nominaColonneNuove = () =>
        /nascosto_il|nascosto_da|motivo_nascosto/.test(voce.colonne) ||
        Object.keys(voce.patch ?? {}).some((k) => ['nascosto_il', 'nascosto_da', 'motivo_nascosto'].includes(k));
      const esito = (): { data: Riga[] | null; error: { code?: string; message: string } | null } => {
        if (tabella === 'segnalazioni') return { data: db.segnalazione ? [db.segnalazione] : [], error: null };
        if (tabella !== 'messages') return { data: [], error: null };
        if (db.cade) return { data: null, error: { message: 'rete caduta' } };
        if (db.senzaColonna && nominaColonneNuove()) {
          return { data: null, error: { code: '42703', message: 'column messages.nascosto_il does not exist' } };
        }
        const righe = db.messaggi.filter((m) => voce.filtri.every(([c, v]) => m[c] === v));
        if (voce.patch) for (const r of righe) Object.assign(r, voce.patch);
        // Senza la migrazione la riga intera («*») arriva senza le colonne nuove, come nel database vero.
        const comeNelDatabase = (r: Riga): Riga => {
          if (!db.senzaColonna) return { ...r };
          const { nascosto_il: _a, nascosto_da: _b, motivo_nascosto: _c, ...resto } = r;
          return resto;
        };
        return { data: righe.map(comeNelDatabase), error: null };
      };
      const q: Record<string, unknown> = {};
      q.select = (c?: string) => { if (!voce.patch && c) voce.colonne = c; return q; };
      q.eq = (c: string, v: unknown) => { voce.filtri.push([c, v]); return q; };
      q.is = (c: string, v: unknown) => { voce.filtri.push([c, v]); return q; };
      q.filter = (c: string, op: string, v: unknown) => { if (op !== 'is') throw new Error(`filtro ${op} non finto`); voce.filtri.push([c, v]); return q; };
      q.update = (p: Riga) => { voce.patch = p; db.scritture.push(voce); return q; };
      q.maybeSingle = async () => { const e = esito(); return { data: e.data?.[0] ?? null, error: e.error }; };
      q.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(esito()).then(ok, ko);
      return q;
    },
  }),
}));

import { POST as accogli } from '@/app/api/admin/segnalazioni/accogli/route';
import { PATCH as comunicaEsito } from '@/app/api/segnalazioni/route';

const chiamaAccogli = async (corpo: Record<string, unknown>) => {
  const r = await (accogli as unknown as (r: Request) => Promise<Response>)(new Request('http://x/api/admin/segnalazioni/accogli', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: SEGNALAZIONE, ...corpo }),
  }));
  return { status: r.status, corpo: (await r.json()) as { ok?: boolean; giaAssente?: boolean; giaNascosto?: boolean; error?: { code?: string; message?: string } } };
};
const chiamaEsito = async () => {
  const r = await (comunicaEsito as unknown as (r: Request) => Promise<Response>)(new Request('http://x/api/segnalazioni', {
    method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: SEGNALAZIONE }),
  }));
  return { status: r.status, corpo: (await r.json().catch(() => null)) as { error?: { message?: string } } | null };
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(ADESSO);
  db.segnalazione = { id: SEGNALAZIONE, tipo: 'messaggio', oggetto_id: MESSAGGIO, stato: 'accolta' };
  db.messaggi = [{ id: MESSAGGIO, conversation_id: 'c-1', sender_id: 'u-1', nascosto_il: null }];
  db.senzaColonna = false;
  db.cade = false;
  db.scritture = [];
  comunicate.length = 0;
});
afterEach(() => { vi.useRealTimers(); });

describe('R16-001 · accogliere un messaggio lo nasconde', () => {
  it('con le colonne nuove: il messaggio si nasconde con data, staff e motivo', async () => {
    const r = await chiamaAccogli({ motivo: 'Insulti al venditore, verificati nella conversazione.' });
    expect(r.status, 'un messaggio accolto riceveva 409 e la decisione non entrava mai').toBe(200);
    expect(r.corpo.ok).toBe(true);
    expect(r.corpo.giaAssente).toBeUndefined();
    expect(db.scritture).toEqual([{
      tabella: 'messages',
      colonne: '',
      patch: { nascosto_il: ADESSO.toISOString(), nascosto_da: ADMIN, motivo_nascosto: 'Insulti al venditore, verificati nella conversazione.' },
      filtri: [['id', MESSAGGIO], ['nascosto_il', null]],
    }]);
    expect(db.messaggi[0].nascosto_il).toBe(ADESSO.toISOString());
  });

  it('già nascosto: un secondo «Accolta» non riscrive il quando, il chi e il perché', async () => {
    const prima = { nascosto_il: '2026-12-01T08:00:00.000Z', nascosto_da: 'aaaaaaaa-0000-4000-8000-000000000099', motivo_nascosto: 'Primo controllo dello staff.' };
    Object.assign(db.messaggi[0], prima);
    const r = await chiamaAccogli({ motivo: 'Seconda decisione sulla stessa segnalazione.' });
    expect(r.status).toBe(200);
    expect(r.corpo).toMatchObject({ ok: true, giaNascosto: true });
    expect(db.messaggi[0], 'il secondo accoglimento cancellava la data e lo staff del primo').toMatchObject(prima);
  });

  it('senza motivo vale quello di sistema', async () => {
    const r = await chiamaAccogli({});
    expect(r.status).toBe(200);
    expect(db.scritture[0]?.patch).toMatchObject({ motivo_nascosto: 'Segnalazione accolta dallo staff' });
  });

  it('senza la migrazione: 409 MIGRAZIONE_MANCANTE, e non si dice «fatto»', async () => {
    db.senzaColonna = true;
    const r = await chiamaAccogli({ motivo: 'Insulti al venditore, verificati nella conversazione.' });
    expect(r.status).toBe(409);
    expect(r.corpo.error?.code).toBe('MIGRAZIONE_MANCANTE');
    expect(r.corpo.error?.message).toMatch(/modifica al database/);
    expect(db.messaggi[0].nascosto_il).toBeNull();
  });

  it('il messaggio non c\'è più (zero righe): è già fuori, la decisione si può registrare', async () => {
    db.messaggi = [];
    const r = await chiamaAccogli({});
    expect(r.status).toBe(200);
    expect(r.corpo).toMatchObject({ ok: true, giaAssente: true });
  });

  it('se la scrittura cade: 500, niente «fatto»', async () => {
    db.cade = true;
    const r = await chiamaAccogli({});
    expect(r.status).toBe(500);
    expect(r.corpo.ok).not.toBe(true);
  });

  it('«rimetti» resta solo per le recensioni: un messaggio non si tocca', async () => {
    const r = await chiamaAccogli({ azione: 'rimetti' });
    expect(r.status).toBe(409);
    expect(db.scritture).toEqual([]);
  });
});

describe('R16-001 · l\'esito «rimosso» di un messaggio parte solo se è nascosto', () => {
  it('messaggio nascosto: l\'esito parte', async () => {
    db.messaggi[0].nascosto_il = '2026-12-05T09:00:00.000Z';
    const r = await chiamaEsito();
    expect(r.status, 'un messaggio accolto non riceveva mai il suo esito').toBe(200);
    expect(comunicate).toEqual([SEGNALAZIONE]);
  });

  it('messaggio che non c\'è più: è già fuori, l\'esito parte', async () => {
    db.messaggi = [];
    const r = await chiamaEsito();
    expect(r.status).toBe(200);
    expect(comunicate).toEqual([SEGNALAZIONE]);
  });

  it('messaggio ancora visibile: 409, niente esito', async () => {
    const r = await chiamaEsito();
    expect(r.status).toBe(409);
    expect(r.corpo?.error?.message).toMatch(/ancora visibile/);
    expect(comunicate).toEqual([]);
  });

  it('senza la colonna nuova: 409 «serve prima una modifica al database», niente esito', async () => {
    db.senzaColonna = true;
    const r = await chiamaEsito();
    expect(r.status).toBe(409);
    expect(r.corpo?.error?.message).toMatch(/serve prima una modifica al database/);
    expect(comunicate).toEqual([]);
  });

  it('se la lettura cade, si ferma: non manda «rimosso» senza saperlo', async () => {
    db.cade = true;
    const r = await chiamaEsito();
    expect(r.status).toBe(409);
    expect(r.corpo?.error?.message).toMatch(/Non riesco a verificare/);
    expect(comunicate).toEqual([]);
  });
});
