import { describe, it, expect, vi, beforeEach } from 'vitest';

const stato = vi.hoisted(() => ({ lavoro: { stato: 'sconosciuto', errore: null as string | null } as Record<string, unknown> }));

vi.mock('@/lib/agenti/n8n', () => ({ leggiLavoro: async () => stato.lavoro }));
vi.mock('@/lib/agenti/rotta', () => ({
  conAgente: (_f: unknown, gestore: (c: Record<string, unknown>) => unknown) => (req: Request) =>
    gestore({ req, email: 'anna@esempio.it', profile: { role: 'seller' } }),
}));

const GET = (await import('@/app/api/agente/stato/route')).GET as unknown as (r: Request) => Promise<Response>;
const LAVORO = '11111111-2222-4333-8444-555555555555';
const chiedi = () => GET(new Request(`http://localhost/api/agente/stato?lavoro=${LAVORO}`));

describe('stato del lavoro: n8n giù non è «scheda non trovata»', () => {
  beforeEach(() => { stato.lavoro = { stato: 'sconosciuto', errore: null }; });

  it.each(['n8n non risponde', 'n8n ha risposto 503', 'collegamento con l’AD non acceso'])('«%s» risponde 503, che la pagina non conta', async (errore) => {
    stato.lavoro = { stato: 'sconosciuto', errore };
    expect((await chiedi()).status).toBe(503);
  });

  it('una scheda davvero sconosciuta resta 404', async () => {
    stato.lavoro = { stato: 'sconosciuto', errore: 'n8n ha risposto 404' };
    expect((await chiedi()).status).toBe(404);
  });
});
