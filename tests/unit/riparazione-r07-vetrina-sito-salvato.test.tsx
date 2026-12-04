import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  defaultSite, normalizeSite, pageBySlug, resolveMenu, RICHTEXT_MAX, type StoreSite,
} from '@/lib/store-site';
import { sanitizeRichText } from '@/lib/sanitize-html';

/**
 * «SITO SALVATO!» E IL SITO TORNAVA QUELLO DI PARTENZA.
 *
 * Un testo incollato da un documento ha a-capo e spazi non separabili (U+00A0). Il negoziante lo
 * scrive a 3.836 caratteri, sotto il tetto di 4.000: il browser e il server lo accettavano. Poi il
 * server lo pulisce, ogni spazio non separabile diventa «&nbsp;» (cinque caratteri in più), e
 * salvava 4.036 caratteri senza ricontrollare. Alla rilettura un solo blocco fuori regola buttava
 * via TUTTO il sito: pagine in «non trovata», menu spento, tema «classico».
 */

const stato = vi.hoisted(() => ({
  aggiorna: vi.fn(),
  // Tutte le mutazioni del montaggio: la prima è il «Salva sito» di SiteEditor (il genitore si
  // disegna prima dei figli, che hanno le loro).
  mutazioni: [] as { mutationFn: (s: unknown) => Promise<unknown> }[],
  profilo: null as null | Record<string, unknown>,
}));

vi.mock('@/lib/api/middleware', () => ({
  withSellerAuth: (h: (ctx: { user: { id: string }; req: Request }) => unknown) => (req: Request) =>
    h({ user: { id: 'negozio-1' }, req }),
}));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: () => ({ update: (v: unknown) => ({ eq: async () => { stato.aggiorna(v); return { error: null }; } }) }),
  }),
}));
vi.mock('@/lib/supabase/client', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: null } }) } },
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }), usePathname: () => '/seller/site', useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  useMutation: (opzioni: { mutationFn: (s: unknown) => Promise<unknown> }) => {
    stato.mutazioni.push(opzioni);
    return { mutate: vi.fn(), isPending: false };
  },
  useQuery: () => ({ data: stato.profilo, isLoading: false, isError: false, refetch: vi.fn() }),
}));

const { PUT } = await import('@/app/api/seller/site/route');
const { default: SiteEditor } = await import('@/components/seller/site/SiteEditor');

// 40 righe da 92 caratteri, ognuna con uno spazio non separabile, unite da «<br>» (l'a-capo salvato).
const RIGA = `${'a'.repeat(90)} b`;
const TESTO = Array.from({ length: 40 }, () => RIGA).join('<br>');

const sitoConChiSiamo = (body: string): StoreSite => {
  const base = defaultSite();
  return {
    theme: 'moderno',
    pages: [
      base.pages[0],
      {
        id: 'chi', slug: 'chi-siamo', title: 'Chi siamo', visibility: 'public', seo: { noindex: false },
        sections: [
          { id: 't1', type: 'richText', enabled: true, config: { heading: 'La nostra storia', body } },
          { id: 'f1', type: 'faq', enabled: true, config: { heading: 'Domande', items: [{ q: 'Aprite la domenica?', a: 'Sì, la mattina.' }] } },
        ],
      },
    ],
    menu: { enabled: true, links: [{ id: 'l1', label: 'Chi siamo', target: { kind: 'page', pageId: 'chi' } }] },
  };
};

beforeEach(() => {
  stato.aggiorna.mockReset();
  stato.mutazioni = [];
  stato.profilo = null;
});

describe('il caso è vero', () => {
  it('3.836 caratteri scritti, 4.036 dopo la pulizia del server', () => {
    expect(TESTO.length).toBe(3836);
    expect(TESTO.length).toBeLessThanOrEqual(RICHTEXT_MAX);
    expect(sanitizeRichText(TESTO).length).toBe(4036);
  });
});

describe('alla rilettura un blocco fuori regola non butta via il sito', () => {
  it('tiene pagine, menu e tema, e lascia fuori solo il blocco troppo lungo', () => {
    const salvato = JSON.parse(JSON.stringify(sitoConChiSiamo(sanitizeRichText(TESTO))));
    const letto = normalizeSite(salvato);
    expect(letto.theme, 'il tema torna «classico»').toBe('moderno');
    const chi = pageBySlug(letto, 'chi-siamo');
    expect(chi, 'la pagina «Chi siamo» va in «non trovata»').toBeDefined();
    expect(chi?.sections.map((s) => s.id)).toEqual(['f1']);
    expect(resolveMenu(letto, 'negozio-1').map((l) => l.href), 'il menu si spegne').toEqual(['/store/negozio-1/chi-siamo']);
  });
});

describe('la rotta ricontrolla il testo pulito', () => {
  const salva = (site: StoreSite) =>
    PUT(new Request('http://x/api/seller/site', {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ site }),
    }) as never);

  it('rifiuta con 400 e dice quale blocco, senza scrivere nel database', async () => {
    const res = await salva(sitoConChiSiamo(TESTO));
    const json = await res.json();
    expect(stato.aggiorna, 'il sito oltre il tetto finiva nel database').not.toHaveBeenCalled();
    expect(res.status).toBe(400);
    expect(json.error.message).toMatch(/Pagina «Chi siamo», blocco 1, testo/);
  });

  it('controprova: lo stesso testo senza spazi non separabili si salva', async () => {
    const res = await salva(sitoConChiSiamo(TESTO.replace(/ /g, ' ')));
    expect(res.status).toBe(200);
    expect(stato.aggiorna).toHaveBeenCalledTimes(1);
  });
});

describe('l\'editor non manda un sito che il server allungherebbe oltre il tetto', () => {
  it('il salvataggio si ferma prima della richiesta e dice dove, invece di «Sito salvato!»', async () => {
    stato.profilo = { id: 'negozio-1', store_name: 'Forno', store_site: sitoConChiSiamo('') };
    renderToStaticMarkup(<SiteEditor />);
    const richiesta = vi.fn(async () => new Response(JSON.stringify({ ok: true, data: { site: {} } }), { status: 200 }));
    vi.stubGlobal('fetch', richiesta);
    try {
      await expect(stato.mutazioni[0].mutationFn(sitoConChiSiamo(TESTO))).rejects.toThrow(/Pagina «Chi siamo», blocco 1, testo/);
      expect(richiesta).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
