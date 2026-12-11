import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * R06 — UNA RICHIESTA «DA FARE» SI PUÒ SCARTARE DALL'ADMIN.
 *
 * L'Admin poteva agire solo sulle richieste col lavoro dell'AD pronto («in_attesa»). Se il giro dell'AD non ne
 * mandava una, restava «da_fare» per sempre: occupava uno dei 5 posti del negozio e tornava in cima a ogni giro.
 * Adesso «scarta» vale anche su «da_fare»: cambia solo lo stato (nessuna riga si cancella), il negozio è avvisato.
 * «approva» e «rimanda» su «da_fare» restano rifiutati, e così «scarta» su una richiesta già chiusa.
 * La guardia è quella vera della rotta (lib/api/middleware.ts): solo un amministratore entra.
 */

type Riga = Record<string, unknown>;

const mondo = vi.hoisted(() => ({
  tabelle: {} as Record<string, Riga[]>,
  cancellazioni: [] as string[],
  rpc: [] as string[],
  utente: null as null | { id: string },
}));

/** Un database finto minimo: filtri veri, scritture vere, e ogni `delete` o `rpc` contato. */
function client() {
  const from = (t: string) => {
    const righe = (mondo.tabelle[t] ??= []);
    const filtri: Array<(r: Riga) => boolean> = [];
    let valori: Riga | null = null;
    let cancella = false;
    let unico = false;
    let lim = Infinity;
    const q: Record<string, unknown> = {};
    Object.assign(q, {
      select: () => q,
      order: () => q,
      limit: (n: number) => ((lim = n), q),
      update: (v: Riga) => ((valori = v), q),
      insert: (v: Riga | Riga[]) => (righe.push(...(Array.isArray(v) ? v : [v])), q),
      delete: () => ((cancella = true), mondo.cancellazioni.push(t), q),
      eq: (c: string, v: unknown) => (filtri.push((r) => r[c] === v), q),
      in: (c: string, vs: unknown[]) => (filtri.push((r) => vs.includes(r[c])), q),
      is: (c: string, v: unknown) => (filtri.push((r) => (r[c] ?? null) === v), q),
      single: () => ((unico = true), q),
      maybeSingle: () => ((unico = true), q),
      then: (ok: (x: unknown) => unknown, ko: (e: unknown) => unknown) => {
        const prese = righe.filter((r) => filtri.every((f) => f(r)));
        if (valori) for (const r of prese) Object.assign(r, valori);
        if (cancella) mondo.tabelle[t] = righe.filter((r) => !prese.includes(r));
        const data = prese.slice(0, lim).map((r) => ({ ...r }));
        return Promise.resolve({ data: unico ? (data[0] ?? null) : data, count: prese.length, error: null }).then(ok, ko);
      },
    });
    return q;
  };
  return { from, rpc: async (nome: string) => (mondo.rpc.push(nome), { data: null, error: null }) };
}

vi.mock('@/lib/supabase/server', () => ({
  getCurrentUser: async () => mondo.utente,
  getServerSupabase: async () => ({}),
  getAdminSupabase: () => client(),
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock('@/lib/audit', () => ({ writeAudit: vi.fn(async () => undefined) }));

import { GET, POST } from '@/app/api/admin/richieste-negozi/route';
import { __resetRateLimitBuckets } from '@/lib/rate-limit';

const ADMIN = 'aaaaaaaa-0000-4000-8000-000000000001';
const NEGOZIO = 'bbbbbbbb-0000-4000-8000-000000000002';
const FERMA = 'cccccccc-0000-4000-8000-000000000003';
const ADESSO = Date.parse('2026-12-11T10:00:00Z');

function richiestaFerma(): Riga {
  return {
    id: FERMA, seller_id: NEGOZIO, testo: 'Mettete in vetrina le focacce del sabato', stato: 'da_fare',
    proposta: null, prima: null, nota_ad: null, nota_nicola: null, esito: null,
    creata_il: '2026-12-01T09:00:00.000Z', proposta_il: null, decisa_il: null, decisa_da: null,
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(ADESSO);
  __resetRateLimitBuckets();
  mondo.tabelle = {
    profiles: [
      { id: ADMIN, role: 'admin', is_approved: true },
      { id: NEGOZIO, role: 'seller', is_approved: true, store_name: 'Forno Bianchi', full_name: 'Anna Bianchi' },
    ],
    richieste_negozi: [richiestaFerma()],
    notifications: [],
  };
  mondo.cancellazioni = [];
  mondo.rpc = [];
  mondo.utente = { id: ADMIN };
});

const decidi = (corpo: Riga) =>
  POST(new Request('http://localhost/api/admin/richieste-negozi', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.1' },
    body: JSON.stringify(corpo),
  }) as never);
const daFare = () =>
  GET(new Request('http://localhost/api/admin/richieste-negozi?da_fare=1', { headers: { 'x-forwarded-for': '10.0.0.1' } }) as never);
const ferma = () => mondo.tabelle.richieste_negozi.find((r) => r.id === FERMA)!;

describe('R06 — l\'Admin scarta una richiesta «da fare»', () => {
  it('amministratore: la richiesta passa a «scartata», il negozio è avvisato, niente si cancella', async () => {
    const res = await decidi({ id: FERMA, azione: 'scarta', nota: 'Le focacce le avete già in vetrina.' });

    expect(res.status).toBe(200);
    expect(((await res.json()) as { data?: Riga }).data).toMatchObject({ id: FERMA, stato: 'scartata', negozioAvvisato: true });
    expect(ferma()).toMatchObject({
      stato: 'scartata', decisa_da: ADMIN, decisa_il: new Date(ADESSO).toISOString(), nota_nicola: 'Le focacce le avete già in vetrina.',
      testo: 'Mettete in vetrina le focacce del sabato', proposta: null, esito: null,
    });
    expect(mondo.tabelle.richieste_negozi, 'la richiesta deve restare, solo con lo stato cambiato').toHaveLength(1);
    expect(mondo.cancellazioni, 'scartare non cancella niente').toEqual([]);
    expect(mondo.rpc, 'scartare non scrive niente nella vetrina').toEqual([]);
    const avvisi = mondo.tabelle.notifications.filter((n) => n.user_id === NEGOZIO);
    expect(avvisi).toHaveLength(1);
    expect(String(avvisi[0].body)).toContain('Le focacce le avete già in vetrina.');
  });

  it('un secondo clic trova la richiesta già decisa: 409, nessun secondo avviso', async () => {
    await decidi({ id: FERMA, azione: 'scarta' });
    const res = await decidi({ id: FERMA, azione: 'scarta' });
    expect(res.status).toBe(409);
    expect(mondo.tabelle.notifications).toHaveLength(1);
  });

  it('«approva» su una richiesta senza lavoro non passa: resta «da_fare»', async () => {
    const res = await decidi({ id: FERMA, azione: 'approva' });
    expect(res.status).toBe(409);
    expect(ferma().stato).toBe('da_fare');
    expect(mondo.rpc).toEqual([]);
  });

  it('«rimanda» su una richiesta ferma in «da_fare» non passa: 409, la riga resta com\'era, nessun avviso', async () => {
    Object.assign(ferma(), { nota_nicola: 'Prima le foto delle focacce.' });
    const prima = { ...ferma() };
    const res = await decidi({ id: FERMA, azione: 'rimanda', nota: 'Cambia il testo della vetrina.' });
    expect(res.status).toBe(409);
    expect(ferma()).toEqual(prima);
    expect(ferma()).toMatchObject({ stato: 'da_fare', nota_nicola: 'Prima le foto delle focacce.' });
    expect(mondo.tabelle.notifications).toEqual([]);
    expect(mondo.rpc).toEqual([]);
  });

  it('«scarta» su una richiesta già approvata non passa: 409, la riga resta com\'era, nessun avviso', async () => {
    Object.assign(ferma(), { stato: 'approvata', decisa_da: ADMIN, decisa_il: '2026-12-05T08:00:00.000Z', nota_nicola: null });
    const prima = { ...ferma() };
    const res = await decidi({ id: FERMA, azione: 'scarta', nota: 'Ci ho ripensato.' });
    expect(res.status).toBe(409);
    expect(ferma()).toEqual(prima);
    expect(ferma().stato).toBe('approvata');
    expect(mondo.tabelle.notifications).toEqual([]);
    expect(mondo.cancellazioni).toEqual([]);
  });

  it('utente non amministratore (il negozio): rifiutato, la richiesta non cambia', async () => {
    mondo.utente = { id: NEGOZIO };
    const res = await decidi({ id: FERMA, azione: 'scarta' });
    expect(res.status).toBe(403);
    expect(ferma()).toMatchObject({ stato: 'da_fare', decisa_da: null });
    expect(mondo.tabelle.notifications).toEqual([]);
    expect(mondo.cancellazioni).toEqual([]);
  });

  it('chi non è entrato: rifiutato, la richiesta non cambia', async () => {
    mondo.utente = null;
    const res = await decidi({ id: FERMA, azione: 'scarta' });
    expect(res.status).toBe(401);
    expect(ferma()).toMatchObject({ stato: 'da_fare', decisa_da: null });
    expect(mondo.tabelle.notifications).toEqual([]);
    expect(mondo.cancellazioni).toEqual([]);
  });
});

describe('R06 — l\'Admin vede le richieste ancora «da fare»', () => {
  it('amministratore: le legge col nome del negozio', async () => {
    const res = await daFare();
    expect(res.status).toBe(200);
    const corpo = (await res.json()) as { data?: { attiva?: boolean; daFare?: number; ferme?: Riga[] } };
    expect(corpo.data).toMatchObject({ attiva: true, daFare: 1 });
    expect(corpo.data?.ferme).toEqual([
      { id: FERMA, negozio: 'Forno Bianchi', testo: 'Mettete in vetrina le focacce del sabato', creataIl: '2026-12-01T09:00:00.000Z', notaNicola: null },
    ]);
  });

  it('una richiesta già scartata non è più fra quelle da fare', async () => {
    await decidi({ id: FERMA, azione: 'scarta' });
    const corpo = (await (await daFare()).json()) as { data?: { ferme?: Riga[] } };
    expect(corpo.data?.ferme).toEqual([]);
  });

  it('utente non amministratore o non entrato: rifiutato', async () => {
    mondo.utente = { id: NEGOZIO };
    expect((await daFare()).status).toBe(403);
    mondo.utente = null;
    expect((await daFare()).status).toBe(401);
  });
});
