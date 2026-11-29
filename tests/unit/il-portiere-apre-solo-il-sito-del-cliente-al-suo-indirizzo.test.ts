import { describe, expect, it, vi } from 'vitest';

/**
 * 29/11/2026 — Il portiere vero (middleware.ts) e l'indirizzo nome.vercel.app di un cliente: lì passa solo il sito
 * del cliente, con la stessa politica di sicurezza delle altre pagine; il marketplace e il rimando di
 * mycity-phi.vercel.app al dominio vero restano com'erano. Rossa se il ramo del cliente sparisce dal portiere, se
 * scavalca il rimando dell'indirizzo vecchio, o se prende per un cliente un indirizzo del marketplace.
 */
vi.mock('@supabase/ssr', () => ({
  createServerClient: () => ({ auth: { getUser: async () => ({ data: { user: null }, error: null }) }, from: () => ({}) }),
}));
vi.mock('@/lib/rate-limit', async () => ({
  ...(await vi.importActual<Record<string, unknown>>('@/lib/rate-limit')),
  getClientIp: () => '127.0.0.1',
  rateLimitAsync: async () => ({ allowed: true }),
}));
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://esempio.supabase.co';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'chiave-finta';
process.env.MIDDLEWARE_CACHE_SECRET = 'segreto-di-prova';
process.env.NEXT_PUBLIC_APP_URL = 'https://www.mycity-marketplace.com';

const { middleware } = await import('@/middleware');
const { NextRequest } = await import('next/server');
const chiedi = (url: string) => middleware(new NextRequest(new URL(url), { headers: { host: new URL(url).host } }));

describe('il portiere e l’indirizzo del cliente', () => {
  it('raquel-cafe.vercel.app/ va al sito del cliente, con la politica di sicurezza', async () => {
    const r = await chiedi('https://raquel-cafe.vercel.app/');
    expect(r.headers.get('x-middleware-rewrite')).toBe('https://raquel-cafe.vercel.app/sito-del-dominio');
    expect(r.headers.get('content-security-policy')).toContain("default-src 'self'");
  });
  it('sull’indirizzo del cliente il carrello non c’è', async () => {
    const r = await chiedi('https://raquel-cafe.vercel.app/checkout/pagamento');
    expect(r.status).toBe(404);
  });
  it('mycity-phi.vercel.app rimanda ancora al dominio vero; il marketplace non passa dal sito del cliente', async () => {
    const vecchio = await chiedi('https://mycity-phi.vercel.app/');
    expect(vecchio.status).toBe(308);
    expect(vecchio.headers.get('location')).toBe('https://www.mycity-marketplace.com/');
    const casa = await chiedi('https://www.mycity-marketplace.com/sito/raquel-cafe-ffb27af9');
    expect(casa.headers.get('x-middleware-rewrite') ?? '').not.toContain('sito-del-dominio');
    const anteprima = await chiedi('https://mycity-git-main-nicolaerotarus-projects.vercel.app/');
    expect(anteprima.headers.get('x-middleware-rewrite') ?? '').not.toContain('sito-del-dominio');
  });
});
