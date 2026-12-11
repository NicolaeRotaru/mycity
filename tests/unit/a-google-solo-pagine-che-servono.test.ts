/**
 * 11/12/2026 — A GOOGLE SOLO LE PAGINE CHE SERVONO.
 *
 * - La mappa del sito elencava il negozio di prova pubblico (ffb27af9-…, «PROVA», 0 prodotti) e la
 *   ricerca interna `/search`: due pagine che Google non deve indicizzare.
 * - Un negozio senza nessun prodotto disponibile e' una pagina vuota: fuori dalla mappa, ma solo se la
 *   lettura dei prodotti e' completa (con un errore o un tetto si tengono tutti, come prima).
 * - robots.txt chiudeva '/admin/' ma non '/admin' (senza barra), e lasciava aperte tre pagine private.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const PROVA_PUBBLICO = 'ffb27af9-ad17-42a5-8215-a7ad3dfe0224';

const stato: { client: unknown } = { client: null };
vi.mock('@/lib/supabase/anonimo', () => ({ creaClientAnonimo: () => stato.client }));

type Riga = Record<string, unknown>;
function finto(tabelle: Record<string, Riga[]>, conErrore: string[] = []) {
  return {
    from(t: string) {
      let righe = [...(tabelle[t] ?? [])];
      const b: Record<string, unknown> = {};
      b.select = () => b;
      b.eq = (c: string, v: unknown) => { righe = righe.filter((r) => r[c] === v); return b; };
      b.in = (c: string, v: unknown[]) => { righe = righe.filter((r) => v.includes(r[c])); return b; };
      b.order = () => b;
      b.limit = () => b;
      b.range = (da: number, a: number) => { righe = righe.slice(da, a + 1); return b; };
      b.then = (ok: (x: unknown) => unknown) =>
        ok(conErrore.includes(t) ? { data: null, error: { message: 'giu' } } : { data: righe, error: null });
      return b;
    },
  };
}

const TABELLE = {
  seller_public_profiles: [
    { id: 'vero-1', created_at: '2026-01-01' },
    { id: 'vuoto-1', created_at: '2026-01-01' },
    { id: PROVA_PUBBLICO, created_at: '2026-01-01' },
  ],
  categories: [],
  products: [
    { id: 'p-vero', seller_id: 'vero-1', status: 'available', category_id: null, created_at: '2026-01-01' },
    { id: 'p-prova', seller_id: PROVA_PUBBLICO, status: 'available', category_id: null, created_at: '2026-01-01' },
  ],
};

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://finto.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'chiave-finta');
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://mycity-marketplace.com');
});
afterEach(() => { vi.unstubAllEnvs(); });

describe('la mappa del sito', () => {
  it('non elenca il negozio di prova pubblico, né i suoi prodotti, né la ricerca interna', async () => {
    stato.client = finto(TABELLE);
    const { default: sitemap } = await import('@/app/sitemap');
    const urls = (await sitemap()).map((v) => v.url);
    expect(urls.some((u) => u.includes(PROVA_PUBBLICO)), 'Il negozio di prova pubblico e\' nella mappa').toBe(false);
    expect(urls.some((u) => u.endsWith('/product/p-prova'))).toBe(false);
    expect(urls.some((u) => u.endsWith('/search')), 'La ricerca interna e\' nella mappa').toBe(false);
    expect(urls).toContain('https://mycity-marketplace.com/store/vero-1');
    expect(urls).toContain('https://mycity-marketplace.com/product/p-vero');
  });

  it('non elenca un negozio senza prodotti disponibili', async () => {
    stato.client = finto(TABELLE);
    const { default: sitemap } = await import('@/app/sitemap');
    const urls = (await sitemap()).map((v) => v.url);
    expect(urls.some((u) => u.endsWith('/store/vuoto-1')), 'Un negozio vuoto e\' nella mappa').toBe(false);
  });

  it('se la lettura dei prodotti cade, i negozi veri restano tutti', async () => {
    stato.client = finto(TABELLE, ['products']);
    const { default: sitemap } = await import('@/app/sitemap');
    const urls = (await sitemap()).map((v) => v.url);
    expect(urls).toContain('https://mycity-marketplace.com/store/vero-1');
    expect(urls).toContain('https://mycity-marketplace.com/store/vuoto-1');
    expect(urls.some((u) => u.includes(PROVA_PUBBLICO))).toBe(false);
  });
});

describe('robots.txt in produzione', () => {
  it('chiude le aree private anche senza la barra finale e le tre pagine private', async () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    const { default: robots } = await import('@/app/robots');
    const r = robots().rules;
    const disallow = (Array.isArray(r) ? r[0] : r).disallow as string[];
    for (const p of ['/admin', '/seller', '/rider', '/favorites', '/shared-cart', '/accetta-condizioni']) {
      expect(disallow, `${p} manca dal robots.txt`).toContain(p);
    }
    // Le pagine pubbliche che cominciano quasi uguale restano aperte: '/seller' non tocca '/sell'.
    expect(disallow.some((d) => '/sell'.startsWith(d))).toBe(false);
  });
});
