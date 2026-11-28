// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { disegna, contantiDaStripeVuota } from './aiuti/cabina-admin';

/**
 * Onda 3 R05-001 — La finestra dei pagabili (contanti HELD e ritiri al banco da regolare, mille righe
 * dal consegnato prima) conteneva anche righe che la 916 non segnerà mai e che crescono sempre: ritiri
 * rimborsati in parte, contanti con il reclamo perso o la contestazione persa, contanti rimborsati.
 * Con mille di queste più vecchie, il contante da versare di un negozio restava fuori dal tetto: niente
 * cifra del lunedì, niente tasto «Bonifico fatto», e l'avviso «ricarica per il resto» non lo riportava.
 *
 * Il finto server fa come quello vero: applica filtri (anche `and`/`or` annidati), ordinamenti e
 * limite, e non restituisce mai più di mille righe. Orologio finto: lunedì 23/11/2026.
 */

type Riga = Record<string, unknown>;
const stato = vi.hoisted(() => ({
  tabelle: {} as Record<string, Record<string, unknown>[]>,
  chiamate: [] as { p_order_ids: string[]; p_ritiri: string[]; p_importo_cents: number }[],
}));

const MAX_RIGHE = 1000;

/** Divide alle virgole di primo livello: quelle dentro le parentesi restano insieme. */
function spezza(s: string): string[] {
  const pezzi: string[] = [];
  let p = 0;
  let cur = '';
  for (const ch of s) {
    if (ch === '(') p++;
    if (ch === ')') p--;
    if (ch === ',' && p === 0) { pezzi.push(cur); cur = ''; } else cur += ch;
  }
  if (cur) pezzi.push(cur);
  return pezzi.map((x) => x.trim());
}

/** Un filtro di PostgREST (`colonna.operatore.valore`, `and(...)`, `or(...)`) come funzione. */
function condizione(expr: string): (r: Riga) => boolean {
  const e = expr.trim();
  const logico = /^(and|or)\((.*)\)$/.exec(e);
  if (logico) {
    const parti = spezza(logico[2]).map(condizione);
    return logico[1] === 'and' ? (r) => parti.every((c) => c(r)) : (r) => parti.some((c) => c(r));
  }
  const punto = e.indexOf('.');
  const col = e.slice(0, punto);
  let resto = e.slice(punto + 1);
  const nega = resto.startsWith('not.');
  if (nega) resto = resto.slice(4);
  const p2 = resto.indexOf('.');
  const op = resto.slice(0, p2);
  const val = resto.slice(p2 + 1);
  const base = (r: Riga): boolean => {
    const v = r[col];
    switch (op) {
      case 'eq': return v !== null && v !== undefined && String(v) === val;
      case 'neq': return v !== null && v !== undefined && String(v) !== val;
      case 'is': return val === 'null' ? v === null || v === undefined : String(v) === val;
      case 'in': {
        if (v === null || v === undefined) return false;
        return val.replace(/^\(/, '').replace(/\)$/, '').split(',').map((x) => x.trim()).includes(String(v));
      }
      default: throw new Error(`operatore non previsto dal finto server: ${op}`);
    }
  };
  // Come SQL: un confronto con NULL non è vero, nemmeno negato (salvo «is»).
  return nega ? (r) => (op === 'is' ? !base(r) : r[col] !== null && r[col] !== undefined && !base(r)) : base;
}

function tabella(nome: string) {
  const filtri: Array<(r: Riga) => boolean> = [];
  const ordini: { col: string; asc: boolean }[] = [];
  let limite = Infinity;
  let conta = false;
  const b: Record<string, unknown> = {
    select: (_c?: string, o?: { count?: string }) => { conta = !!o?.count; return b; },
    eq: (c: string, v: unknown) => { filtri.push(condizione(`${c}.eq.${String(v)}`)); return b; },
    is: (c: string, v: unknown) => { filtri.push(condizione(`${c}.is.${String(v)}`)); return b; },
    in: (c: string, v: unknown[]) => { filtri.push(condizione(`${c}.in.(${v.join(',')})`)); return b; },
    not: (c: string, op: string, v: unknown) => { filtri.push(condizione(`${c}.not.${op}.${String(v)}`)); return b; },
    or: (s: string) => { filtri.push(condizione(`or(${s})`)); return b; },
    order: (c: string, o?: { ascending?: boolean }) => { ordini.push({ col: c, asc: o?.ascending !== false }); return b; },
    limit: (n: number) => { limite = n; return b; },
    then: (ok: (r: unknown) => unknown, ko?: (e: unknown) => unknown) => {
      let righe = (stato.tabelle[nome] ?? []).filter((r) => filtri.every((f) => f(r)));
      const totale = righe.length;
      righe = [...righe].sort((x, y) => {
        for (const { col, asc } of ordini) {
          const d = String(x[col] ?? '').localeCompare(String(y[col] ?? ''));
          if (d !== 0) return asc ? d : -d;
        }
        return 0;
      });
      righe = righe.slice(0, Math.min(limite, MAX_RIGHE));
      return Promise.resolve({ data: righe, error: null, count: conta ? totale : null }).then(ok, ko);
    },
  };
  return new Proxy(b, {
    get: (t, k) => {
      if (typeof k === 'symbol' || k in t) return (t as Record<string | symbol, unknown>)[k];
      throw new Error(`metodo non previsto dal finto server: ${String(k)}`);
    },
  });
}

/** Gli stessi cancelli della 916 (righe e tabelle), e la cifra uguale. */
function segnaBonificoManuale(args: { p_order_ids: string[]; p_ritiri: string[]; p_importo_cents: number }) {
  const ordini = new Map((stato.tabelle.orders ?? []).map((o) => [o.id as string, o]));
  const senzaPratiche = (o: Riga) =>
    (o.dispute_status == null || o.dispute_status === 'WON') && (o.internal_dispute_status == null || o.internal_dispute_status === 'RESOLVED');
  const contanti = args.p_order_ids.map((id) => ordini.get(id)).filter(
    (o) => o && o.payout_status === 'HELD' && o.payment_method === 'cod' && o.stripe_transfer_id == null && senzaPratiche(o) && o.payment_status !== 'REFUNDED',
  );
  const ritiri = (args.p_ritiri ?? []).map((id) => ordini.get(id)).filter(
    (o) => o && o.payout_status === 'CASH_IN_STORE' && !o.payout_at && senzaPratiche(o) && !['REFUNDED', 'PARTIALLY_REFUNDED'].includes(String(o.payment_status)),
  );
  if (contanti.length !== args.p_order_ids.length || ritiri.length !== (args.p_ritiri ?? []).length) {
    return { data: null, error: { message: 'BONIFICO_CAMBIATO: ordini non più da segnare' } };
  }
  const contantiCents = contanti.reduce((s, o) => s + Number(o!.seller_payout_cents), 0);
  const commissione = ritiri.reduce((s, o) => s + Number(o!.application_fee_cents ?? 0), 0);
  const importo = contantiCents - Math.min(contantiCents, commissione);
  if (args.p_importo_cents !== importo) return { data: null, error: { message: `BONIFICO_CAMBIATO: la cifra è ${importo}` } };
  return { data: contanti.length, error: null };
}

vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    from: (t: string) => tabella(t),
    rpc: vi.fn(async (nome: string, args: { p_order_ids: string[]; p_ritiri: string[]; p_importo_cents: number }) => {
      if (nome !== 'segna_bonifico_manuale') return { data: [], error: null };
      stato.chiamate.push(args);
      return segnaBonificoManuale(args);
    }),
  },
}));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children?: ReactNode }) => createElement('a', { href }, children) }));
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k, useLocale: () => 'it' }));

let chiudi: (() => void) | null = null;
beforeEach(() => {
  vi.stubGlobal('fetch', contantiDaStripeVuota);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-23T08:00:00Z'));
  stato.chiamate = [];
  stato.tabelle = {};
});
afterEach(() => {
  chiudi?.();
  chiudi = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const contante = (id: string, venditore: string, quando: string, cents: number): Riga => ({
  id, seller_id: venditore, total_price: cents / 100, seller_payout_cents: cents, seller_payout_reversed_cents: 0,
  application_fee_cents: 100, wallet_applied_cents: 0, dispute_status: null, internal_dispute_status: null,
  payment_status: 'PAID', payout_status: 'HELD', payout_at: null, stripe_transfer_id: null, delivery_status: 'DELIVERED',
  payment_method: 'cod', created_at: quando, delivered_at: quando,
  seller: { store_name: venditore === 'forno' ? 'Pane Quotidiano' : `Bottega ${venditore}`, billing_iban: 'IT60X0542811101000000123456' },
});

/** Un istante di luglio 2026: tutte le righe ferme sono consegnate prima del contante da versare (2/8). */
const diLuglio = (i: number) => new Date(Date.UTC(2026, 6, 1) + i * 60_000).toISOString();

/**
 * Mille righe ferme per sempre, tutte di luglio: 400 ritiri al banco rimborsati in parte (la commissione
 * non si regola più), 300 contanti col reclamo perso, 200 con la contestazione in banca persa, 100
 * rimborsati per intero. Nessuna diventerà mai pagabile.
 */
function righeFerme(): Riga[] {
  const righe: Riga[] = [];
  for (let i = 0; i < 1000; i++) {
    const r = contante(`fermo-${String(i).padStart(4, '0')}`, 'bottega', diLuglio(i), 700);
    if (i < 400) Object.assign(r, { payout_status: 'CASH_IN_STORE', payment_status: 'PARTIALLY_REFUNDED' });
    else if (i < 700) Object.assign(r, { internal_dispute_status: 'LOST' });
    else if (i < 900) Object.assign(r, { dispute_status: 'LOST' });
    else Object.assign(r, { payment_status: 'REFUNDED' });
    righe.push(r);
  }
  return righe;
}

async function apri() {
  const mod = (await import('@/app/admin/payouts/page')) as { default: () => ReactNode };
  const r = await disegna(createElement(mod.default));
  chiudi = r.chiudi;
  return r.host;
}

/** La cifra «Da versare lunedì» del negozio che ha più da versare (il primo in elenco). */
function daVersareLunedi(host: HTMLElement): string {
  const etichetta = Array.from(host.querySelectorAll('p')).find((p) => p.textContent === 'Da versare lunedì');
  return etichetta?.nextElementSibling?.textContent ?? '';
}

describe('Onda 3 R05-001 — le righe ferme per sempre non spingono fuori il contante da versare', () => {
  it('con mille righe ferme più vecchie, il contante del 2/8 è nel lunedì e nel bonifico', async () => {
    stato.tabelle = {
      orders: [...righeFerme(), contante('contante-da-versare', 'forno', '2026-08-02T15:00:00.000Z', 1800)],
      returns: [],
      disputes: [],
    };
    const host = await apri();

    // Una sola riga pagabile: la cifra è intera, non «almeno».
    expect(daVersareLunedi(host), 'il contante da versare è rimasto fuori dalla finestra dei pagabili').toMatch(/^18,00\s*€$/);
    expect(host.textContent).not.toContain('Contanti da versare oltre');

    vi.stubGlobal('prompt', () => 'TRN-ONDA3');
    const tasto = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('Bonifico fatto'));
    expect(tasto, 'il tasto «Bonifico fatto» non c’è').toBeDefined();
    await act(async () => { tasto!.click(); await new Promise((ok) => setTimeout(ok, 20)); });
    expect(stato.chiamate).toHaveLength(1);
    expect(stato.chiamate[0].p_order_ids).toEqual(['contante-da-versare']);
    expect(stato.chiamate[0].p_ritiri).toEqual([]);
    expect(stato.chiamate[0].p_importo_cents).toBe(1800);
    expect(host.textContent).toContain('Segnati 1 ordini come pagati.');
  });

  it('le righe ferme restano in pagina, «In sospeso» o fuori dai totali, e non entrano nel bonifico', async () => {
    stato.tabelle = {
      orders: [...righeFerme().slice(300), contante('contante-da-versare', 'forno', '2026-08-02T15:00:00.000Z', 1800)],
      returns: [],
      disputes: [],
    };
    const host = await apri();

    // Il contante col reclamo perso si vede ancora, fermo; il negozio «bottega» non ha niente da versare.
    expect(host.textContent).toContain('Fermo: reclamo o contestazione');
    expect(host.textContent).toContain('Incassato al banco');
    expect(host.textContent).toContain('Bottega bottega');
    const tasti = Array.from(host.querySelectorAll('button')).filter((b) => b.textContent?.includes('Bonifico fatto'));
    expect(tasti, 'solo il negozio col contante pagabile ha il tasto').toHaveLength(1);
  });
});
