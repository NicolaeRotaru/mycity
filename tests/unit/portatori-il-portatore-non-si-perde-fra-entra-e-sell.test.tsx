/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';

/**
 * 4/12/2026 — IL PORTATORE NON SI PERDE FRA /entra E /sell.
 *
 * `/entra?da=x` → bottone → `/sell?da=x` → l'invio del modulo manda `portatore: 'x'` a
 * /api/seller/apply. Il portatore viaggia nell'indirizzo: niente cookie, niente localStorage.
 * Se un anello della catena lo lascia cadere, queste prove diventano rosse.
 *
 * Qui si montano le pagine vere (/entra e /sell). Il modulo del negozio è finto: ha un tasto che
 * lo «invia» con i dati di un bar, così si guarda cosa parte verso il server.
 */

const stato = vi.hoisted(() => ({
  autenticato: true,
  chiamate: [] as Array<{ url: string; corpo: Record<string, unknown> }>,
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));
vi.mock('@/lib/supabase/client', () => ({
  supabase: { auth: { getUser: async () => ({ data: { user: { id: 'utente-1', email: 'bar@esempio.it' } } }) } },
}));
vi.mock('@/components/hooks/useProfile', () => ({
  useProfile: () => ({ isAuthenticated: stato.autenticato, isLoading: false, isSeller: false }),
}));
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: { role: 'buyer', approval_status: 'pending', email: 'bar@esempio.it' }, isLoading: false }),
  // La mutazione vera: `mutate` esegue davvero il `mutationFn` della pagina.
  useMutation: (o: { mutationFn: (v: unknown) => Promise<unknown> }) => ({
    mutate: (v: unknown) => { void o.mutationFn(v).catch(() => undefined); },
    isPending: false,
  }),
  useQueryClient: () => ({}),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/components/SellerApplicationForm', () => ({
  default: ({ onSubmit }: { onSubmit: (d: Record<string, unknown>) => void }) =>
    createElement('button', { 'data-prova': 'invia', onClick: () => onSubmit({ storeName: 'Bar Roma', businessType: 'bar' }) }, 'invia'),
}));

const { default: SellPage } = await import('@/app/sell/page');
const { default: EntraPage } = await import('@/app/entra/page');

const entra = async (da?: string | string[]) =>
  renderToStaticMarkup(await EntraPage({ searchParams: Promise.resolve(da === undefined ? {} : { da }) }));

const bottone = (html: string) => /<a[^>]*href="([^"]+)"[^>]*>[^<]*Iscrivi il tuo negozio/.exec(html)?.[1]?.replace(/&amp;/g, '&');

let radice: Root;
let contenitore: HTMLElement;

async function apriSell(query: string) {
  window.history.pushState({}, '', `/sell${query}`);
  contenitore = document.createElement('div');
  document.body.appendChild(contenitore);
  radice = createRoot(contenitore);
  await act(async () => { radice.render(createElement(SellPage)); });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  stato.autenticato = true;
  stato.chiamate = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: { body: string }) => {
    stato.chiamate.push({ url, corpo: JSON.parse(init.body) });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }));
});

afterEach(async () => {
  await act(async () => { radice?.unmount(); });
  contenitore?.remove();
  vi.unstubAllGlobals();
});

describe('/entra', () => {
  it('porta il portatore al bottone, e dice chi ti ha mandato solo se è nell\'elenco', async () => {
    const html = await entra('esempio-associazione');
    expect(bottone(html)).toBe('/sell?da=esempio-associazione');
    expect(html).toContain('Ti ha mandato qui');
  });

  it('uno slug valido ma sconosciuto non mostra nessun nome, però viaggia lo stesso', async () => {
    const html = await entra('un-nome-che-non-conosciamo');
    expect(html).not.toContain('Ti ha mandato qui');
    expect(bottone(html)).toBe('/sell?da=un-nome-che-non-conosciamo');
  });

  it('uno slug storto non viaggia e non mostra niente', async () => {
    const html = await entra('<script>x</script>');
    expect(html).not.toContain('Ti ha mandato qui');
    expect(html).not.toContain('script>x');
    expect(bottone(html)).toBe('/sell');
  });

  it('senza portatore il bottone porta a /sell; con due `da` conta il primo', async () => {
    expect(bottone(await entra())).toBe('/sell');
    expect(bottone(await entra(['uno', 'due']))).toBe('/sell?da=uno');
  });

  it('dice le quattro cose: gratis, pagina preparata da noi, 10% solo sul venduto, clienti tuoi', async () => {
    const testo = (await entra()).replace(/<[^>]+>/g, ' ');
    expect(testo).toContain('Entrare è gratis');
    expect(testo).toContain('prepariamo noi');
    expect(testo).toMatch(/10% solo su quello che vendi tramite MyCity/);
    expect(testo).toContain('I clienti restano tuoi');
  });

  it('niente cookie e niente localStorage: la pagina non li nomina nemmeno', async () => {
    const html = await entra('esempio-associazione');
    expect(html).not.toMatch(/localStorage|document\.cookie/);
  });
});

describe('/sell', () => {
  it('chi non è entrato: il bottone di accesso riporta a /sell con il portatore dentro returnTo', async () => {
    stato.autenticato = false;
    await apriSell('?da=vita-in-centro');
    const href = contenitore.querySelector('a')?.getAttribute('href') ?? '';
    expect(href.startsWith('/sign-in?')).toBe(true);
    expect(new URL(href, 'https://esempio.test').searchParams.get('returnTo')).toBe('/sell?da=vita-in-centro');
  });

  it('chi è entrato: l\'invio del modulo manda il portatore al server', async () => {
    await apriSell('?da=vita-in-centro');
    await act(async () => { (contenitore.querySelector('[data-prova="invia"]') as HTMLElement).click(); });
    expect(stato.chiamate).toHaveLength(1);
    expect(stato.chiamate[0].url).toBe('/api/seller/apply');
    expect(stato.chiamate[0].corpo.portatore).toBe('vita-in-centro');
    expect(stato.chiamate[0].corpo.storeName).toBe('Bar Roma');
  });

  it('senza `da`, o con uno slug storto, al server non va nessun portatore', async () => {
    for (const query of ['', '?da=', '?da=storto%20%21%21', `?da=${'a'.repeat(41)}`, '?altro=1']) {
      stato.chiamate = [];
      await apriSell(query);
      await act(async () => { (contenitore.querySelector('[data-prova="invia"]') as HTMLElement).click(); });
      expect(stato.chiamate, query).toHaveLength(1);
      expect('portatore' in stato.chiamate[0].corpo, query).toBe(false);
      await act(async () => { radice.unmount(); });
      contenitore.remove();
    }
  });

  it('il portatore non finisce in cookie né in localStorage', async () => {
    document.cookie = '';
    await apriSell('?da=vita-in-centro');
    await act(async () => { (contenitore.querySelector('[data-prova="invia"]') as HTMLElement).click(); });
    expect(document.cookie).toBe('');
    expect(window.localStorage.length).toBe(0);
  });
});
