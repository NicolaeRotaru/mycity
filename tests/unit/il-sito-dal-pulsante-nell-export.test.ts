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

const risposte: Record<string, { data: unknown; error: unknown }> = {};
const colonne: Record<string, string[]> = {};
function catena(tabella: string) {
  const c: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'or', 'single', 'update', 'insert', 'order', 'limit', 'range']) {
    c[m] = vi.fn((x?: unknown) => {
      if (m === 'select') (colonne[tabella] ??= []).push(String(x));
      return m === 'single' ? Promise.resolve(risposte[tabella] ?? { data: null, error: null }) : c;
    });
  }
  (c as { then?: unknown }).then = (ok: (v: unknown) => void) => ok(risposte[tabella] ?? { data: [], error: null });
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
  for (const k of Object.keys(risposte)) delete risposte[k];
  for (const k of Object.keys(colonne)) delete colonne[k];
});

describe('l export e le tabelle del sito dal pulsante', () => {
  it('prima della 999zt (42P01 da Postgres, PGRST205 da PostgREST): tre sezioni vuote e file completo', async () => {
    risposte.siti_dal_pulsante = { data: null, error: { code: '42P01', message: 'relation "public.siti_dal_pulsante" does not exist' } };
    risposte.siti_dal_pulsante_archivio = { data: null, error: { code: 'PGRST205', message: 'Could not find the table' } };
    risposte.richieste_sito_dal_pulsante = { data: null, error: { code: '42P01', message: 'relation does not exist' } };
    const c = await scarica();
    for (const sezione of Object.values(SEZIONI)) expect(c[sezione], sezione).toEqual([]);
    expect(completo(c)).toBe(true);
  });

  it('un guasto vero resta un guasto: sezione null e file incompleto', async () => {
    risposte.siti_dal_pulsante = { data: null, error: { code: '57P01', message: 'connessione caduta' } };
    const c = await scarica();
    expect(c.sito_dal_pulsante).toBeNull();
    expect(completo(c)).toBe(false);
  });

  it('con la 999zt: le righe escono, e il codice del lavoro non si chiede', async () => {
    risposte.siti_dal_pulsante = { data: [{ seller_id: UTENTE.id, nome_attivita: 'Forno di Prova', sito_stato: 'pronto' }], error: null };
    const c = await scarica();
    expect(c.sito_dal_pulsante).toEqual([expect.objectContaining({ nome_attivita: 'Forno di Prova' })]);
    for (const tabella of Object.keys(SEZIONI)) {
      expect(colonne[tabella]?.length, tabella).toBeGreaterThan(0);
      for (const scelta of colonne[tabella] ?? []) expect(scelta, tabella).not.toMatch(/lavoro/);
    }
  });
});
