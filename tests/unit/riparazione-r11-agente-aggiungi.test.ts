import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * R11-004 — COL PAGAMENTO ONLINE ACCESO IL «SÌ» DELL'AGENTE NON SBLOCCA PIÙ IN CONTANTI.
 *
 * Prima il pulsante «Aggiungi attività» apriva sempre un abbonamento in contanti, anche con l'interruttore
 * del pagamento online acceso. Poi il titolare, dal link, andava a pagare con la carta e la cassa dei servizi
 * (lib/agenzia/cassa-servizi.ts) rispondeva «Hai già un abbonamento attivo»: trova una riga `active`.
 * Adesso, come all'accettazione dal link, col pagamento online acceso la pagina la sblocca il pagamento.
 *
 * Lo sblocco in contanti è finto e scrive nella tabella finta degli abbonamenti, come fa quello vero.
 */

const stato = vi.hoisted(() => ({
  online: false,
  nuova: true,
  abbonamenti: [] as Array<{ seller_id: string; fascia: string; stato: string; origine: string }>,
  avvisi: [] as Array<{ titolo: string; testo: string }>,
}));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/stripe/webhook/comune', () => ({
  notifyAdmins: vi.fn(async (titolo: string, testo: string) => {
    stato.avvisi.push({ titolo, testo });
  }),
}));
vi.mock('@/lib/agenzia/pagamento-servizi', async (originale) => ({
  ...(await originale<typeof import('@/lib/agenzia/pagamento-servizi')>()),
  pagamentoOnlineAttivo: () => stato.online,
}));
vi.mock('@/lib/agenzia/abbonamento-contanti', () => ({
  sbloccaInContanti: async (_a: unknown, id: string, fascia: string) => {
    stato.abbonamenti.push({ seller_id: id, fascia, stato: 'active', origine: 'contanti' });
    return { esito: 'sbloccata', fascia };
  },
  sbloccoRiuscito: (e: { esito: string }) => e.esito !== 'guasto',
  segnaLaSceltaSulPreventivo: async () => true,
}));
vi.mock('@/lib/agenti/rotta', () => ({
  conAgente: (_f: unknown, gestore: (c: Record<string, unknown>) => unknown) => (req: Request) =>
    gestore({ req, email: 'agente@esempio.it', profile: { role: 'seller' }, user: { id: 'u1' } }),
}));
vi.mock('@/lib/agenti/n8n', () => ({
  leggiLavoro: async () => ({ stato: 'pronta', venditore: 'agente@esempio.it', risultato: {}, prima: { nome: 'Bar Sport', tipo: 'Bar', citta: 'Piacenza', indirizzo: 'Via Roma 1', campi: [] } }),
}));
vi.mock('@/lib/agenzia/nuova-attivita', async (originale) => ({
  ...(await originale<typeof import('@/lib/agenzia/nuova-attivita')>()),
  attivitaGiaIscritta: async () => null,
  iscriviAttivita: async () => ({ ok: true, id: 'negozio-1', nuova: stato.nuova, sito: null }),
}));
vi.mock('@/lib/agenzia/dopo-iscrizione', () => ({ avviaDopoLIscrizione: vi.fn() }));
vi.mock('@/lib/agenti/completa-dopo', async (originale) => ({
  ...(await originale<typeof import('@/lib/agenti/completa-dopo')>()),
  completaDopoIlSi: vi.fn(async () => undefined),
}));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => {
    const q: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'in', 'limit', 'update']) q[m] = () => q;
    q.maybeSingle = async () => ({ data: null, error: null });
    q.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: [{ seller_id: 'negozio-1' }], error: null }).then(ok);
    return { from: () => q };
  },
}));

const { POST } = await import('@/app/api/agente/aggiungi/route');

const premi = (fascia = 'business') =>
  (POST as unknown as (r: Request) => Promise<Response>)(
    new Request('http://localhost/api/agente/aggiungi', {
      method: 'POST',
      body: JSON.stringify({ lavoro: '11111111-2222-4333-8444-555555555555', mycity: true, fascia, servizi: ['sito_web'] }),
    }),
  );

/** La stessa domanda che fa la cassa dei servizi prima di aprirsi. */
const laCassaRifiuta = () => stato.abbonamenti.some((r) => r.seller_id === 'negozio-1' && (r.stato === 'active' || r.stato === 'past_due'));

beforeEach(() => {
  stato.online = false;
  stato.nuova = true;
  stato.abbonamenti = [];
  stato.avvisi = [];
});

describe('R11-004 — il «Sì» col pagamento online acceso', () => {
  it('non apre un abbonamento in contanti: la cassa, dopo, non trova niente che la fermi', async () => {
    stato.online = true;
    const risposta = await premi();
    expect(risposta.status).toBe(201);
    expect(laCassaRifiuta(), 'il «Sì» ha sbloccato in contanti: la cassa risponderebbe «Hai già un abbonamento attivo»').toBe(false);
    const corpo = (await risposta.json()) as { ok: boolean; data: { link: unknown; sbloccata: boolean; giaOnline: boolean } };
    expect(corpo.ok).toBe(true);
    expect(corpo.data.sbloccata).toBe(false);
    expect(corpo.data.giaOnline).toBe(false);
  });

  it('a Nicola non dice che i contanti si ritirano al primo servizio, ma che si sblocca col pagamento', async () => {
    stato.online = true;
    await premi('premium');
    expect(stato.avvisi).toHaveLength(1);
    const testo = stato.avvisi[0]?.testo ?? '';
    expect(testo).not.toMatch(/contanti/i);
    expect(testo).not.toMatch(/NON si è sbloccata/);
    expect(testo).toMatch(/paga online/);
  });

  it('anche su un’attività che c’era già, ripremuto, non sblocca in contanti', async () => {
    stato.online = true;
    stato.nuova = false;
    expect((await premi()).status).toBe(200);
    expect(laCassaRifiuta()).toBe(false);
  });

  it('col pagamento online spento il «Sì» sblocca in contanti come prima', async () => {
    stato.online = false;
    const risposta = await premi();
    expect(risposta.status).toBe(201);
    expect(stato.abbonamenti).toEqual([{ seller_id: 'negozio-1', fascia: 'business', stato: 'active', origine: 'contanti' }]);
    const corpo = (await risposta.json()) as { data: { sbloccata: boolean } };
    expect(corpo.data.sbloccata).toBe(true);
    expect(stato.avvisi[0]?.testo ?? '').toMatch(/i contanti si ritirano al primo servizio/);
  });
});
