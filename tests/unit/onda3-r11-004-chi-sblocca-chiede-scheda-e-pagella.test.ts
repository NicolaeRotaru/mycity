import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * ONDA 3 · R11-004 — CHI SBLOCCA IN CONTANTI CHIEDE SCHEDA E PAGELLA SOLO QUANDO SERVONO.
 *
 * Le due strade che sbloccano in contanti, viste da fuori (lib/agenzia/abbonamento-contanti.ts è finto e
 * registra le opzioni):
 *  · il pulsante «Aggiungi attività» per un'attività che c'era già → `apriSchedaEPagella: true`, dopo la risposta;
 *  · lo stesso pulsante per un'attività che nasce adesso → no (parte il flusso 16 con la sua analisi);
 *  · l'accettazione dal link (pagamento online spento) → sì: il negozio c'era già.
 */

const stato = vi.hoisted(() => ({
  opzioni: [] as Array<Record<string, unknown> | undefined>,
  nuova: false,
}));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/env', () => ({ env: { appUrl: () => 'https://www.mycity-marketplace.com' } }));
vi.mock('@/lib/email/client', () => ({ sendEmail: async () => ({ ok: true }) }));
vi.mock('@/lib/email/templates', () => ({ accessoDopoIlPreventivoTemplate: () => ({ subject: 'Entra', html: '<p>Entra</p>' }) }));
vi.mock('@/lib/stripe/webhook/comune', () => ({ notifyAdmins: vi.fn(async () => undefined) }));
vi.mock('@/lib/agenzia/pagamento-servizi', async (originale) => ({
  ...(await originale<typeof import('@/lib/agenzia/pagamento-servizi')>()),
  pagamentoOnlineAttivo: () => false,
}));
vi.mock('@/lib/agenzia/scheda-dopo-abbonamento', () => ({ leggiSchedaEPagellaAperte: async () => false, schedaPerIlSito: () => null }));
vi.mock('@/lib/agenzia/scheda-cliente', () => ({ campiPerIlProfilo: () => ({}), leggiSchedaSalvata: () => null }));
vi.mock('@/lib/agenzia/ordine-sdg', () => ({ creaOrdineSdg: vi.fn(async () => undefined) }));
vi.mock('@/lib/agenzia/abbonamento-contanti', () => ({
  sbloccaInContanti: async (_a: unknown, _id: string, fascia: string, opzioni?: Record<string, unknown>) => {
    stato.opzioni.push(opzioni);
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
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => {
    const q: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'in', 'limit', 'update']) q[m] = () => q;
    q.maybeSingle = async () => ({ data: null, error: null });
    q.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: [{ seller_id: 'negozio-1' }], error: null }).then(ok);
    return {
      from: () => q,
      auth: {
        admin: {
          updateUserById: async () => ({ error: null }),
          generateLink: async () => ({ data: { properties: { action_link: 'https://accesso' } }, error: null }),
        },
      },
    };
  },
}));

const { POST } = await import('@/app/api/agente/aggiungi/route');
const { accettaPreventivoColCodice } = await import('@/lib/agenzia/preventivo-col-codice');

const premi = () =>
  (POST as unknown as (r: Request) => Promise<Response>)(
    new Request('http://localhost/api/agente/aggiungi', { method: 'POST', body: JSON.stringify({ lavoro: '11111111-2222-4333-8444-555555555555', fascia: 'business', servizi: ['sito_web'] }) }),
  );

beforeEach(() => {
  stato.opzioni = [];
  stato.nuova = false;
});

describe('R11-004 — chi chiede scheda e pagella', () => {
  it('il pulsante, per un attività che c era già: sì, dopo la risposta', async () => {
    stato.nuova = false;
    expect((await premi()).status).toBe(200);
    expect(stato.opzioni).toHaveLength(1);
    expect(stato.opzioni[0]).toMatchObject({ apriSchedaEPagella: true });
    expect(typeof stato.opzioni[0]?.dopo).toBe('function');
  });

  it('il pulsante, per un attività che nasce adesso: no (c è il flusso 16)', async () => {
    stato.nuova = true;
    expect((await premi()).status).toBe(201);
    expect(stato.opzioni[0]).toMatchObject({ apriSchedaEPagella: false });
  });

  it('l accettazione dal link: sì', async () => {
    const esito = await accettaPreventivoColCodice({
      preventivo: { sellerId: 'negozio-1', stato: 'aperto', fasciaScelta: null, nomeAttivita: 'Bar Sport' },
      codice: 'c'.repeat(64),
      email: 'titolare@esempio.it',
      fascia: 'base',
    });
    expect(esito.ok).toBe(true);
    expect(stato.opzioni).toEqual([{ apriSchedaEPagella: true }]);
  });
});
