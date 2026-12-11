import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Il primo messaggio mandato aprendo una conversazione (POST /api/chat/conversations con
 * `firstMessage`) passa dalla rotta dei messaggi, che ha il suo freno: 30 messaggi al minuto per
 * persona, chiave `chat:msg:<persona>`. Se quel freno rispondeva 429, la rotta delle conversazioni
 * salvava il messaggio di lato con l'inserimento diretto: la conversazione col negozio è sempre la
 * stessa, quindi ogni nuova apertura aggiungeva un messaggio oltre il limite (circa 50 al minuto
 * invece di 30, senza campanella).
 *
 * Adesso il 429 del freno è la risposta: il messaggio non si salva e chi chiama riceve 429 con
 * l'attesa. Il freno è quello vero (lib/rate-limit.ts, in memoria); finti solo l'autenticazione,
 * il database, il registro e l'email. L'orologio è finto.
 */

const CLIENTE = '11111111-1111-4111-8111-111111111111';
const NEGOZIO = '22222222-2222-4222-8222-222222222222';
const CONV = '33333333-3333-4333-8333-333333333333';

const stato = vi.hoisted(() => ({ messaggi: [] as Array<Record<string, unknown>> }));

vi.mock('@/lib/email/avviso-messaggio-negozio', () => ({ avvisaNegozioMessaggioNuovo: async () => ({ inviato: true }) }));
vi.mock('@/lib/api/middleware', () => ({
  withAuth: (handler: (ctx: { user: { id: string }; req: Request }) => unknown) =>
    async (req: Request) => handler({ user: { id: CLIENTE }, req }),
}));
vi.mock('@/lib/logger', () => ({
  logger: { error: () => undefined, warn: () => undefined, info: () => undefined, debug: () => undefined },
}));
vi.mock('@/lib/supabase/server', () => {
  const lettura = (riga: () => unknown) => {
    const q: Record<string, unknown> = {};
    q.select = () => q;
    q.eq = () => q;
    q.in = async () => ({ data: [], error: null });
    q.limit = async () => ({ data: [], error: null });
    q.maybeSingle = async () => ({ data: riga(), error: null });
    return q;
  };
  const messaggi = {
    insert: (riga: Record<string, unknown>) => {
      stato.messaggi.push(riga);
      const esito = { data: { id: `m-${stato.messaggi.length}`, created_at: '2026-12-11T10:00:00Z' }, error: null };
      return {
        select: () => ({ single: async () => esito }),
        then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve({ error: null }).then(ok, ko),
      };
    },
  };
  const utente = {
    from: (tabella: string) => {
      if (tabella === 'seller_public_profiles') return lettura(() => ({ id: NEGOZIO }));
      // La conversazione col negozio c'è già: ogni apertura la ritrova.
      if (tabella === 'conversations') return lettura(() => ({ id: CONV }));
      if (tabella === 'messages') return messaggi;
      throw new Error(`tabella inattesa ${tabella}`);
    },
  };
  const admin = {
    from: (tabella: string) => {
      if (tabella === 'conversations') {
        return lettura(() => ({ buyer_id: CLIENTE, seller_id: NEGOZIO, buyer_unread_count: 0, seller_unread_count: 2 }));
      }
      if (tabella === 'profiles' || tabella === 'notifications') {
        return { ...lettura(() => null), insert: async () => ({ error: null }), update: () => lettura(() => null) };
      }
      throw new Error(`tabella inattesa (admin) ${tabella}`);
    },
  };
  return { getServerSupabase: async () => utente, getAdminSupabase: () => admin };
});

const { POST: apriConversazione } = await import('@/app/api/chat/conversations/route');
const { POST: mandaMessaggio } = await import('@/app/api/chat/messages/route');
const { __resetRateLimitBuckets } = await import('@/lib/rate-limit');

const chiama = (rotta: unknown, percorso: string, corpo: Record<string, unknown>) =>
  (rotta as (r: Request) => Promise<Response>)(
    new Request(`http://localhost${percorso}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(corpo),
    }),
  );

const lasciaGirare = () => new Promise((r) => setImmediate(r));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-11T10:00:00Z'));
  __resetRateLimitBuckets();
  stato.messaggi = [];
});

describe('il primo messaggio di una conversazione conta nel limite della chat', () => {
  it('col freno dei messaggi pieno, aprire la conversazione col primo messaggio non salva niente e risponde 429', async () => {
    // 30 messaggi nel minuto dalla chat: il freno è pieno.
    for (let i = 0; i < 30; i++) {
      const r = await chiama(mandaMessaggio, '/api/chat/messages', { conversationId: CONV, body: `messaggio ${i + 1}` });
      expect(r.status).toBe(200);
    }
    await lasciaGirare();
    expect(stato.messaggi).toHaveLength(30);

    const r = await chiama(apriConversazione, '/api/chat/conversations', { sellerId: NEGOZIO, firstMessage: 'il trentunesimo' });
    await lasciaGirare();
    expect(stato.messaggi, 'il primo messaggio è passato oltre il limite della chat').toHaveLength(30);
    expect(r.status).toBe(429);
    expect(Number(r.headers.get('retry-after'))).toBeGreaterThan(0);
  });

  it('aperture ripetute della stessa conversazione non superano i 30 messaggi al minuto', async () => {
    for (let i = 0; i < 30; i++) {
      await chiama(mandaMessaggio, '/api/chat/messages', { conversationId: CONV, body: `messaggio ${i + 1}` });
    }
    // Poi le 20 aperture che il freno delle conversazioni concede nel minuto, ognuna col suo primo messaggio.
    for (let i = 0; i < 20; i++) {
      await chiama(apriConversazione, '/api/chat/conversations', { sellerId: NEGOZIO, firstMessage: `apertura ${i + 1}` });
    }
    await lasciaGirare();
    expect(stato.messaggi.length, 'più di 30 messaggi nello stesso minuto verso lo stesso negozio').toBe(30);
  });

  it('sotto il limite il primo messaggio si salva come prima, una volta, e la risposta resta {conversationId}', async () => {
    const r = await chiama(apriConversazione, '/api/chat/conversations', { sellerId: NEGOZIO, firstMessage: 'Avete il pane senza glutine?' });
    await lasciaGirare();
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ conversationId: CONV });
    expect(stato.messaggi).toEqual([{ conversation_id: CONV, sender_id: CLIENTE, body: 'Avete il pane senza glutine?' }]);
  });
});
