import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Lo staff deve poter leggere il testo di un messaggio della chat segnalato, per decidere. La rotta
 * GET /api/segnalazioni?segnalazione=<id> lo legge col client di servizio, con tre confini:
 *  - solo un amministratore (il portiere VERO, lib/api/middleware.ts: 401 e 403 non leggono niente);
 *  - solo il messaggio indicato dalla segnalazione, mai la conversazione né chi l'ha scritto;
 *  - solo finché c'è una segnalazione su quel messaggio (un altro tipo, o nessuna: 404, niente letto).
 */

const stato = vi.hoisted(() => ({
  letture: [] as Array<{ tabella: string; filtri: Record<string, unknown>; colonne: string }>,
  messaggioCancellato: false,
}));

const PERSONE: Record<string, { id: string; role: string }> = {
  'gettone-admin': { id: 'admin-1', role: 'admin' },
  'gettone-cliente': { id: 'cliente-1', role: 'buyer' },
};
const SEGN_MESSAGGIO = '00000000-0000-4000-8000-0000000000b1';
const SEGN_PRODOTTO = '00000000-0000-4000-8000-0000000000b2';
const SEGN_ASSENTE = '00000000-0000-4000-8000-0000000000b3';
const MESSAGGIO = '00000000-0000-4000-8000-0000000000c1';
const PRODOTTO = '00000000-0000-4000-8000-0000000000d1';
const TESTO = 'Se non mi rimborsi vengo in negozio e te la faccio pagare.';

vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: (tabella: string) => {
      const filtri: Record<string, unknown> = {};
      let colonne = '';
      const q: Record<string, unknown> = {};
      q.select = (c: string) => { colonne = c; return q; };
      q.eq = (c: string, v: unknown) => { filtri[c] = v; return q; };
      q.single = async () => {
        const p = Object.values(PERSONE).find((x) => x.id === filtri.id);
        return p ? { data: { id: p.id, role: p.role, is_approved: true }, error: null } : { data: null, error: { code: 'PGRST116', message: 'no rows' } };
      };
      q.maybeSingle = async () => {
        stato.letture.push({ tabella, filtri: { ...filtri }, colonne });
        if (tabella === 'segnalazioni' && filtri.id === SEGN_MESSAGGIO) return { data: { tipo: 'messaggio', oggetto_id: MESSAGGIO }, error: null };
        if (tabella === 'segnalazioni' && filtri.id === SEGN_PRODOTTO) return { data: { tipo: 'prodotto', oggetto_id: PRODOTTO }, error: null };
        if (tabella === 'messages' && filtri.id === MESSAGGIO && !stato.messaggioCancellato) {
          return {
            data: { body: TESTO, created_at: '2026-12-10T18:00:00Z', sender_id: 'cliente-9', conversation_id: 'conv-9' },
            error: null,
          };
        }
        return { data: null, error: null };
      };
      return q;
    },
  }),
  getCurrentUser: async () => null,
  getServerSupabase: async () => ({}),
}));
vi.mock('@/lib/supabase/anonimo', () => ({
  creaClientAnonimo: () => ({
    auth: {
      getUser: async (g: string) => {
        const p = PERSONE[g];
        return p ? { data: { user: { id: p.id, email: `${p.id}@x.it` } }, error: null } : { data: { user: null }, error: { message: 'gettone non valido' } };
      },
    },
  }),
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn(), spesa: vi.fn() } }));

const { GET } = (await import('@/app/api/segnalazioni/route')) as unknown as { GET: (r: Request, c: unknown) => Promise<Response> };
const { __resetRateLimitBuckets } = await import('@/lib/rate-limit');

const chiedi = (segnalazione: string, gettone?: string) =>
  GET(
    new Request(`http://localhost/api/segnalazioni?segnalazione=${segnalazione}`, {
      headers: gettone ? { authorization: `Bearer ${gettone}` } : {},
    }),
    { params: Promise.resolve({}) },
  );

const lettiMessaggi = () => stato.letture.filter((l) => l.tabella === 'messages');

beforeEach(() => {
  stato.letture = [];
  stato.messaggioCancellato = false;
  __resetRateLimitBuckets();
});

describe('lo staff legge il testo del messaggio segnalato, e solo quello', () => {
  it('l’amministratore riceve il testo del messaggio segnalato, senza chi l’ha scritto né la conversazione', async () => {
    const r = await chiedi(SEGN_MESSAGGIO, 'gettone-admin');
    expect(r.status).toBe(200);
    const corpo = await r.json();
    expect(corpo.messaggio).toEqual({ testo: TESTO, scritto: '2026-12-10T18:00:00Z' });
    expect(JSON.stringify(corpo)).not.toContain('cliente-9');
    expect(JSON.stringify(corpo)).not.toContain('conv-9');
    // Un solo messaggio letto, per il suo id: mai la conversazione.
    expect(lettiMessaggi()).toEqual([{ tabella: 'messages', filtri: { id: MESSAGGIO }, colonne: 'body, created_at' }]);
    expect(stato.letture.some((l) => l.tabella === 'conversations')).toBe(false);
  });

  it('chi non è entrato: 401, e niente si legge', async () => {
    const r = await chiedi(SEGN_MESSAGGIO);
    expect(r.status).toBe(401);
    expect(stato.letture).toEqual([]);
  });

  it('un cliente: 403, e niente si legge', async () => {
    const r = await chiedi(SEGN_MESSAGGIO, 'gettone-cliente');
    expect(r.status).toBe(403);
    expect(stato.letture).toEqual([]);
  });

  it('una segnalazione che non c’è: 404, e nessun messaggio letto', async () => {
    const r = await chiedi(SEGN_ASSENTE, 'gettone-admin');
    expect(r.status).toBe(404);
    expect(lettiMessaggi()).toEqual([]);
  });

  it('una segnalazione su un prodotto: 404, e nessun messaggio letto', async () => {
    const r = await chiedi(SEGN_PRODOTTO, 'gettone-admin');
    expect(r.status).toBe(404);
    expect(lettiMessaggi()).toEqual([]);
  });

  it('un codice che non è una segnalazione: 400, e niente si legge', async () => {
    const r = await chiedi('non-un-codice', 'gettone-admin');
    expect(r.status).toBe(400);
    expect(lettiMessaggi()).toEqual([]);
  });

  it('il messaggio cancellato nel frattempo: messaggio null', async () => {
    stato.messaggioCancellato = true;
    const r = await chiedi(SEGN_MESSAGGIO, 'gettone-admin');
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ messaggio: null });
  });
});
