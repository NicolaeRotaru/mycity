import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * 10/12/2026 (collaudo del pulsante «Genera il mio sito») — «SCARICA I MIEI DATI» E LE TABELLE DELLA 999zt.
 *
 * Il sito, l'archivio dei siti di prima e le richieste del pulsante escono nel file. Finché la 999zt non è applicata
 * le tabelle non ci sono: lì non c'è niente della persona, quindi elenco vuoto e file completo — come il buono regalo
 * in attesa (R08-012). Prima di questa correzione l'export di TUTTI usciva «-INCOMPLETO». Un guasto vero resta un
 * guasto. Il codice del lavoro mandato all'AD non si chiede nemmeno.
 */

const UTENTE = { id: 'user-123', email: 'forno@example.com' };

vi.mock('@/lib/api/middleware', () => ({
  withAuth: (h: (c: { user: typeof UTENTE }) => unknown) => () => h({ user: UTENTE }),
  withAuthRateLimit: (_o: unknown, h: (c: { user: typeof UTENTE }) => unknown) => () => h({ user: UTENTE }),
}));

/**
 * Il database finto. Quinto collaudo: rispondeva sempre le righe della prova, qualunque filtro chiedesse l'export, e
 * togliere il filtro per negozio restava verde. Adesso tiene le righe di più negozi, applica `eq` e `range`, e
 * restituisce solo le colonne chieste: un filtro tolto o una colonna dimenticata si vedono.
 */
const righe: Record<string, Record<string, unknown>[]> = {};
const errori: Record<string, unknown> = {};
const colonne: Record<string, string[]> = {};
function catena(tabella: string) {
  const filtri: [string, unknown][] = [];
  let scelte: string[] | null = null;
  let da = 0;
  let a = Number.POSITIVE_INFINITY;
  const esegui = () => {
    if (errori[tabella]) return { data: null, error: errori[tabella] };
    const passano = (righe[tabella] ?? []).filter((r) => filtri.every(([k, v]) => r[k] === v)).slice(da, a + 1);
    return { data: passano.map((r) => (scelte ? Object.fromEntries(scelte.filter((k) => k in r).map((k) => [k, r[k]])) : r)), error: null };
  };
  const c: Record<string, unknown> = {};
  c.select = vi.fn((x?: unknown) => {
    (colonne[tabella] ??= []).push(String(x));
    const testo = String(x ?? '*');
    scelte = testo.includes('*') || testo.includes('(') ? null : testo.split(',').map((k) => k.trim());
    return c;
  });
  c.eq = vi.fn((k: string, v: unknown) => { filtri.push([k, v]); return c; });
  c.range = vi.fn((x: number, y: number) => { da = x; a = y; return c; });
  for (const m of ['or', 'update', 'insert', 'order', 'limit']) c[m] = vi.fn(() => c);
  const una = () => { const r = esegui(); return Promise.resolve({ data: (r.data as unknown[] | null)?.[0] ?? null, error: r.error }); };
  c.single = vi.fn(una);
  c.maybeSingle = vi.fn(una);
  (c as { then?: unknown }).then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(esegui()).then(ok, ko);
  return c;
}
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: vi.fn(() => ({ from: vi.fn((t: string) => catena(t)), auth: { admin: {} } })),
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));

import { GET } from '@/app/api/account/export/route';

async function scarica() {
  const res = await (GET as unknown as () => Promise<Response>)();
  return (await res.json()) as Record<string, unknown>;
}
const completo = (c: Record<string, unknown>) => (c.export_metadata as { export_completo: boolean }).export_completo;

const SEZIONI = { siti_dal_pulsante: 'sito_dal_pulsante', siti_dal_pulsante_archivio: 'siti_dal_pulsante_in_archivio', richieste_sito_dal_pulsante: 'richieste_di_sito_dal_pulsante' } as const;

beforeEach(() => {
  for (const k of Object.keys(righe)) delete righe[k];
  for (const k of Object.keys(errori)) delete errori[k];
  for (const k of Object.keys(colonne)) delete colonne[k];
});

describe('l export e le tabelle del sito dal pulsante', () => {
  it('prima della 999zt (42P01 da Postgres, PGRST205 da PostgREST): tre sezioni vuote e file completo', async () => {
    errori.siti_dal_pulsante = { code: '42P01', message: 'relation "public.siti_dal_pulsante" does not exist' };
    errori.siti_dal_pulsante_archivio = { code: 'PGRST205', message: 'Could not find the table' };
    errori.richieste_sito_dal_pulsante = { code: '42P01', message: 'relation does not exist' };
    const c = await scarica();
    for (const sezione of Object.values(SEZIONI)) expect(c[sezione], sezione).toEqual([]);
    expect(completo(c)).toBe(true);
  });

  it('un guasto vero resta un guasto: sezione null e file incompleto', async () => {
    errori.siti_dal_pulsante = { code: '57P01', message: 'connessione caduta' };
    const c = await scarica();
    expect(c.sito_dal_pulsante).toBeNull();
    expect(completo(c)).toBe(false);
  });

  it('con la 999zt: le righe escono, e il codice del lavoro non si chiede', async () => {
    righe.siti_dal_pulsante = [{ seller_id: UTENTE.id, nome_attivita: 'Forno di Prova', sito_stato: 'pronto' }];
    const c = await scarica();
    expect(c.sito_dal_pulsante).toEqual([expect.objectContaining({ nome_attivita: 'Forno di Prova' })]);
    for (const tabella of Object.keys(SEZIONI)) {
      expect(colonne[tabella]?.length, tabella).toBeGreaterThan(0);
      for (const scelta of colonne[tabella] ?? []) expect(scelta, tabella).not.toMatch(/lavoro/);
    }
  });

  it('escono solo le righe della persona, e di ogni richiesta lo stato (anche «restituita»)', async () => {
    const ALTRO = 'user-999';
    righe.siti_dal_pulsante = [
      { seller_id: UTENTE.id, nome_attivita: 'Forno di Prova', sito_stato: 'pronto', lavoro_sito: 'lavoro-1' },
      { seller_id: ALTRO, nome_attivita: 'Bar di un altro', sito_stato: 'pronto', lavoro_sito: 'lavoro-2' },
    ];
    righe.siti_dal_pulsante_archivio = [
      { id: 1, seller_id: UTENTE.id, nome_attivita: 'Forno di prima', online_dal: '2026-12-01T10:00:00Z' },
      { id: 2, seller_id: ALTRO, nome_attivita: 'Bar di prima di un altro', online_dal: '2026-12-01T10:00:00Z' },
    ];
    righe.richieste_sito_dal_pulsante = [
      { id: 1, seller_id: UTENTE.id, chiesta_il: '2026-12-10T09:00:00Z', giorno: '2026-12-10', abbonato: false, stato: 'restituita', motivo: null, lavoro: 'lavoro-1' },
      { id: 2, seller_id: ALTRO, chiesta_il: '2026-12-10T09:30:00Z', giorno: '2026-12-10', abbonato: false, stato: 'partita', motivo: null, lavoro: 'lavoro-2' },
    ];
    const c = await scarica();
    expect(c.sito_dal_pulsante).toEqual([expect.objectContaining({ nome_attivita: 'Forno di Prova' })]);
    expect(c.siti_dal_pulsante_in_archivio).toEqual([expect.objectContaining({ nome_attivita: 'Forno di prima' })]);
    expect(c.richieste_di_sito_dal_pulsante).toEqual([expect.objectContaining({ chiesta_il: '2026-12-10T09:00:00Z', stato: 'restituita' })]);
    const tutto = JSON.stringify(c);
    expect(tutto).not.toContain('un altro');
    expect(tutto).not.toContain('09:30');
    expect(tutto).not.toMatch(/lavoro-\d/);
  });
});
