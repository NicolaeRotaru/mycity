import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * L'AGENTE ENTRA NELLA SUA PAGINA QUANDO VUOLE, SENZA IL LINK D'INVITO — 1/12/2026.
 *
 * Nicola: «È veramente uno sbatti gigantesco dover ogni volta aprire un nuovo link, inviarlo. Fai in modo che questo
 * link sia definitivo per quell'account». Essere agente era già per sempre, ma nel sito non c'era una porta per
 * tornarci. /api/agente/io dice solo «sì» o «no» per l'account collegato: il menu dell'account mostra «Pagina
 * dell'agente» e l'accesso porta l'agente alla sua pagina. Un agente a cui Nicola ha tolto l'accesso non la vede;
 * l'admin ha il suo pannello; un guasto non mostra errori, solo nessuna voce in più.
 */

const stato = vi.hoisted(() => ({
  profilo: { role: 'buyer' } as { role: string } | null,
  agente: null as null | { attivo: boolean },
  rotto: false,
  chiesti: [] as string[],
}));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/api/middleware', () => ({
  withAuthRateLimit: (_freno: unknown, gestore: (c: unknown) => Promise<Response>) =>
    (req: Request) => gestore({ user: { id: 'utente-1', email: 'agente@esempio.it' }, profile: stato.profilo, req }),
}));
vi.mock('@/lib/agenti/inviti', () => ({
  agenteDi: async (id: string) => { stato.chiesti.push(id); if (stato.rotto) throw new Error('database giù'); return stato.agente; },
}));

const { GET } = await import('@/app/api/agente/io/route');
const chiedi = async () => {
  const r = await (GET as unknown as (req: Request) => Promise<Response>)(new Request('https://www.mycity-marketplace.com/api/agente/io'));
  return { status: r.status, cache: r.headers.get('cache-control'), corpo: await r.json() };
};

describe('/api/agente/io', () => {
  beforeEach(() => { stato.profilo = { role: 'buyer' }; stato.agente = null; stato.rotto = false; stato.chiesti = []; });

  it('un agente attivo: sì, senza cache', async () => {
    stato.agente = { attivo: true };
    expect(await chiedi()).toEqual({ status: 200, cache: 'no-store', corpo: { ok: true, data: { agente: true } } });
    expect(stato.chiesti).toEqual(['utente-1']);
  });

  it('un agente a cui Nicola ha tolto l accesso: no', async () => {
    stato.agente = { attivo: false };
    expect((await chiedi()).corpo.data.agente).toBe(false);
  });

  it('un account qualunque: no', async () => {
    expect((await chiedi()).corpo.data.agente).toBe(false);
  });

  it('l admin: no, e non si chiede nemmeno', async () => {
    stato.profilo = { role: 'admin' };
    stato.agente = { attivo: true };
    expect((await chiedi()).corpo.data.agente).toBe(false);
    expect(stato.chiesti).toEqual([]);
  });

  it('database giù: no, senza errore a schermo', async () => {
    stato.rotto = true;
    expect(await chiedi()).toEqual({ status: 200, cache: 'no-store', corpo: { ok: true, data: { agente: false } } });
  });
});
