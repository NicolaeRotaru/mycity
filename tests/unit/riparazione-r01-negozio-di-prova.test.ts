/**
 * Il negozio di prova (profilo ffb27af9-ad17-42a5-8215-a7ad3dfe0224) non entra nella mappa del sito
 * e non conta tra i «negozi attivi» di «Chi siamo».
 *
 * 11/12/2026 — Fino a oggi la prova usava 44444444-4444-4444-4444-aaaaaaaa0001, l'id messo il 5/12:
 * nella tabella dei profili non esiste, quindi la prova era verde mentre il negozio vero restava in
 * pubblico. L'id qui sotto e' quello letto l'11/12 nella vista seller_public_profiles.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const PROVA = 'ffb27af9-ad17-42a5-8215-a7ad3dfe0224';

const stato: { client: unknown } = { client: null };
vi.mock('@/lib/supabase/anonimo', () => ({ creaClientAnonimo: () => stato.client }));
vi.mock('@/lib/supabase/server', () => ({ getServerSupabase: async () => stato.client }));
vi.mock('@/lib/cms', () => ({ loadPublishedCmsPage: async () => null }));

type Riga = Record<string, unknown>;
/** Finto database: filtra per, `eq`, risponde al conteggio e alle finestre `range`. */
function finto(tabelle: Record<string, Riga[]>) {
  return {
    from(t: string) {
      let righe = [...(tabelle[t] ?? [])];
      let head = false;
      const b: Record<string, unknown> = {};
      b.select = (_c?: string, o?: { head?: boolean }) => { head = !!o?.head; return b; };
      b.eq = (c: string, v: unknown) => { righe = righe.filter((r) => r[c] === v); return b; };
      b.in = (c: string, v: unknown[]) => { righe = righe.filter((r) => v.includes(r[c])); return b; };
      b.order = () => b;
      b.limit = () => b;
      b.range = (da: number, a: number) => { righe = righe.slice(da, a + 1); return b; };
      b.then = (ok: (x: unknown) => unknown) => ok({ data: head ? null : righe, count: righe.length, error: null });
      return b;
    },
  };
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://finto.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'chiave-finta');
});
afterEach(() => { vi.unstubAllEnvs(); });

describe('il negozio di prova fuori dal pubblico', () => {
  it("l'elenco condiviso dei negozi di prova contiene l'id vero", async () => {
    const { ID_NEGOZI_DI_PROVA, NEGOZI_DI_PROVA } = await import('@/lib/negozi-di-prova');
    expect(ID_NEGOZI_DI_PROVA, "L'id vero del negozio di prova manca nell'elenco condiviso").toContain(PROVA);
    expect(NEGOZI_DI_PROVA.has(PROVA)).toBe(true);
  });

  it('la mappa del sito non elenca il negozio di prova né i suoi prodotti', async () => {
    stato.client = finto({
      seller_public_profiles: [{ id: 'vero-1', created_at: '2026-01-01' }, { id: PROVA, created_at: '2026-01-01' }],
      categories: [],
      products: [
        { id: 'p-vero', seller_id: 'vero-1', status: 'available', category_id: null, created_at: '2026-01-01' },
        { id: 'p-prova', seller_id: PROVA, status: 'available', category_id: null, created_at: '2026-01-01' },
      ],
    });
    const { default: sitemap } = await import('@/app/sitemap');
    const urls = (await sitemap()).map((v) => v.url);
    expect(urls.some((u) => u.endsWith('/store/vero-1'))).toBe(true);
    expect(urls.some((u) => u.includes(PROVA)), 'Il negozio di prova e\' nella mappa per Google').toBe(false);
    expect(urls.some((u) => u.endsWith('/product/p-prova')), 'Un prodotto del negozio di prova e\' nella mappa').toBe(false);
    expect(urls.some((u) => u.endsWith('/product/p-vero'))).toBe(true);
  });

  it('«Chi siamo» non conta il negozio di prova', async () => {
    stato.client = finto({
      seller_public_profiles: [{ id: 'vero-1' }, { id: 'vero-2' }, { id: PROVA }],
    });
    const { default: Pagina } = await import('@/app/about/page');
    const testi: string[] = [];
    const visti = new Set<unknown>();
    const giro = (n: unknown): void => {
      if (n === null || typeof n !== 'object' || visti.has(n)) return;
      visti.add(n);
      if (Array.isArray(n)) { n.forEach(giro); return; }
      const props = (n as { props?: Record<string, unknown> }).props;
      if (props) { for (const v of Object.values(props)) { if (typeof v === 'string') testi.push(v); giro(v); } }
      else for (const v of Object.values(n)) { if (typeof v === 'string') testi.push(v); giro(v); }
    };
    giro(await (Pagina as () => Promise<unknown>)());
    expect(testi).toContain('2');
    expect(testi).not.toContain('3');
  });
});
