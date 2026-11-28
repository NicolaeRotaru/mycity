import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * ONDA 3 · R11-004 — LO SBLOCCO IN CONTANTI APRE SCHEDA E PAGELLA COME IL PRIMO PAGAMENTO ONLINE.
 *
 * Il primo pagamento Stripe chiama `alPrimoAbbonamentoPagato` (indirizzo della scheda nel profilo, flusso 18 con
 * la pagella a Nicola); la strada dei contanti non lo chiamava mai. Casi (dato → atteso):
 *  · primo abbonamento del negozio, chi sblocca lo chiede → chiamato una volta, per quel negozio;
 *  · chi sblocca non lo chiede (un'attività che nasce adesso: c'è il flusso 16) → no;
 *  · seconda pressione, cambio di fascia, un abbonamento avuto prima (contanti fermato, Stripe disdetto) → no;
 *  · con `dopo` il lavoro va lì (dopo la risposta), non si aspetta;
 *  · il pulsante dell'agente lo chiede solo per un'attività che c'era già; l'accettazione dal link sempre.
 */

const stato = vi.hoisted(() => ({
  aperture: [] as string[],
  opzioni: [] as Array<Record<string, unknown> | undefined>,
  nuova: false,
}));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/agenzia/abbonamento-attivo-n8n', () => ({
  alPrimoAbbonamentoPagato: vi.fn(async (_admin: unknown, id: string) => { stato.aperture.push(id); }),
}));

const { sbloccaInContanti } = await import('@/lib/agenzia/abbonamento-contanti');

type Riga = Record<string, unknown>;
const db = { abbonamenti_servizi: [] as Riga[], site_settings: [] as Riga[] };

function finto(): SupabaseClient {
  return {
    from(tabella: keyof typeof db) {
      const filtri: ((r: Riga) => boolean)[] = [];
      let op: 'select' | 'update' | 'insert' = 'select';
      let valori: Riga = {};
      const righe = () => db[tabella].filter((r) => filtri.every((f) => f(r)));
      const esegui = () => {
        if (op === 'insert') { db[tabella].push({ id: `r${db[tabella].length + 1}`, ...valori }); return { data: null, error: null }; }
        if (op === 'update') { const prese = righe(); prese.forEach((r) => Object.assign(r, valori)); return { data: prese.map((r) => ({ id: r.id })), error: null }; }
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

const NEGOZIO = 'negozio-gia-iscritto';

beforeEach(() => {
  db.abbonamenti_servizi = [];
  db.site_settings = [];
  stato.aperture = [];
  stato.opzioni = [];
  stato.nuova = false;
});

describe('R11-004 — sbloccaInContanti al primo abbonamento', () => {
  it('apre scheda e pagella una volta, al primo sblocco chiesto', async () => {
    const admin = finto();
    expect((await sbloccaInContanti(admin, NEGOZIO, 'business', { apriSchedaEPagella: true })).esito).toBe('sbloccata');
    expect(stato.aperture).toEqual([NEGOZIO]);
    // Seconda pressione e cambio di fascia: niente di nuovo.
    expect((await sbloccaInContanti(admin, NEGOZIO, 'business', { apriSchedaEPagella: true })).esito).toBe('gia-sbloccata');
    expect((await sbloccaInContanti(admin, NEGOZIO, 'premium', { apriSchedaEPagella: true })).esito).toBe('cambiata');
    expect(stato.aperture).toEqual([NEGOZIO]);
  });

  it('se chi sblocca non lo chiede, no', async () => {
    await sbloccaInContanti(finto(), NEGOZIO, 'base');
    expect(stato.aperture).toEqual([]);
  });

  it('chi ha già avuto un abbonamento (contanti fermato o Stripe disdetto) non riceve una seconda pagella', async () => {
    db.abbonamenti_servizi = [{ id: 'c0', seller_id: NEGOZIO, fascia: 'base', stato: 'canceled', origine: 'contanti' }];
    expect((await sbloccaInContanti(finto(), NEGOZIO, 'base', { apriSchedaEPagella: true })).esito).toBe('sbloccata');
    db.abbonamenti_servizi = [{ id: 's0', seller_id: 'altro', fascia: 'base', stato: 'canceled', origine: 'stripe' }, { id: 's1', seller_id: 'altro', fascia: 'base', stato: 'canceled', origine: 'stripe' }];
    expect((await sbloccaInContanti(finto(), 'altro', 'base', { apriSchedaEPagella: true })).esito).toBe('sbloccata');
    expect(stato.aperture).toEqual([]);
  });

  it('con «dopo» il lavoro va lì, non si aspetta qui', async () => {
    const lavori: Array<() => Promise<void>> = [];
    await sbloccaInContanti(finto(), NEGOZIO, 'base', { apriSchedaEPagella: true, dopo: (l) => { lavori.push(l); } });
    expect(stato.aperture).toEqual([]);
    expect(lavori).toHaveLength(1);
    await lavori[0]();
    expect(stato.aperture).toEqual([NEGOZIO]);
  });
});
