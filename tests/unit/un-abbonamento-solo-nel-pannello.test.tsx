/**
 * @vitest-environment jsdom
 */
/**
 * 07/12/2026 — UN ABBONAMENTO SOLO NEL PANNELLO DEL VENDITORE.
 *
 * Il 06/12 alle 23:05 Nicola ha firmato il listino nuovo: la versione gratis e UN abbonamento da 100 € al mese,
 * col primo mese gratis. Il 07/12 nel pannello vedeva ancora tre card: «Base 100,00 € al mese, il primo mese
 * 50,00 €», «Business 200,00 €, Consigliato», «Premium 300,00 €», e il bottone «Scegli l'abbonamento».
 * La cassa conosce ancora le tre fasce: scegliendone una il sistema avrebbe registrato un prezzo diverso da
 * quello scritto. Fino al 9/12 l'abbonamento si attiva su WhatsApp, a mano.
 *
 * Qui si prova, sul riquadro della dashboard, sulla pagina Abbonamento e sulla pagina di un servizio, che:
 *  · si legge «Abbonamento: 100 € al mese, il primo mese gratis» e la riga della versione gratis;
 *  · non restano Base, Business, Premium, «Consigliato», i canoni di 200 e 300 € né il primo mese a metà;
 *  · non c'è più niente da spuntare né un bottone che registra una fascia: il bottone apre WhatsApp col
 *    numero vero, e senza numero porta all'Aiuto (mai un link nel vuoto);
 *  · chi ha già un abbonamento lo ritrova com'era.
 * Sul codice del 07/12 mattina queste prove sono rosse: le tre card c'erano.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const stato = vi.hoisted(() => ({
  slug: 'foto-video',
  preventivo: null as unknown,
  inVetrina: false as boolean | null,
  mutazioni: 0,
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/seller/dashboard',
  useParams: () => ({ servizio: stato.slug }),
  notFound: () => { throw new Error('NEXT_NOT_FOUND'); },
  useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined }),
}));
vi.mock('next/link', async () => {
  const { createElement: ce } = await import('react');
  return { default: ({ href, children, ...r }: Record<string, unknown>) => ce('a', { href: String(href), ...r }, children as never) };
});
vi.mock('@tanstack/react-query', () => ({
  useQuery: (o: { queryKey: readonly unknown[] }) => {
    if (o.queryKey[1] === 'preventivo-agenzia') return { data: stato.preventivo, isLoading: false, isError: false, refetch: () => undefined };
    if (o.queryKey[1] === 'in-vetrina') return { data: stato.inVetrina };
    return { data: 0 };
  },
  // Una mutazione nella pagina vorrebbe dire un bottone che registra una fascia: si contano.
  useMutation: () => { stato.mutazioni += 1; return { mutate: () => undefined, isPending: false }; },
  useQueryClient: () => ({ setQueryData: () => undefined, invalidateQueries: () => undefined }),
}));
vi.mock('sonner', () => ({ toast: { success: () => undefined, error: () => undefined } }));
vi.mock('@/lib/supabase/client', () => ({ supabase: { auth: { signOut: async () => ({}) }, from: () => ({}), rpc: async () => ({ data: null }) } }));
vi.mock('@/components/hooks/useProfile', () => ({
  useProfile: () => ({
    profile: { id: 's-1', role: 'seller', store_name: 'Pane Quotidiano', is_approved: true },
    userEmail: 'p@p.it', isAuthenticated: true, isSeller: true,
  }),
}));

import { costruisciPreventivo, leggiImpostazioniAgenzia, type Preventivo } from '@/lib/agenzia/preventivo';
import { ABBONAMENTO_UNICO, RIGA_VERSIONE_GRATIS, bottonePerAttivare } from '@/lib/agenzia/abbonamento-unico';
import { offertaSuMisura } from '@/lib/agenzia/offerta-su-misura';
import { decidiAccessoArea } from '@/lib/auth/decisione-portiere';
import { isMarketplaceBrowsePath } from '@/lib/shopping-access';
import RiquadroAbbonamento from '@/components/seller/RiquadroAbbonamento';
import PaginaDelServizio from '@/app/seller/servizi/[servizio]/page';
import PaginaAbbonamento from '@/app/seller/abbonamento/page';

const accesi: Root[] = [];
async function monta(componente: unknown, props?: Record<string, unknown> | null) {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  const radice = document.createElement('div');
  document.body.appendChild(radice);
  const root = createRoot(radice);
  accesi.push(root);
  await act(async () => { root.render(createElement(componente as never, (props ?? null) as never)); });
  return radice;
}

const vetrina = (attivo: Preventivo['attivo'] = null): Preventivo => costruisciPreventivo({
  idAttivita: 'a1b2c3', nomeAttivita: 'Pane Quotidiano', tipoAttivita: 'negozio',
  dati: { storeLogo: null, storeMedia: [{ type: 'image', url: 'https://x/1.jpg' }], prodotti: [{ images: ['a.jpg'] }], socials: { instagram: 'pane' } },
  impostazioni: leggiImpostazioniAgenzia({}), adesso: new Date('2026-12-07T10:00:00Z'), attivo,
});

/** Quello che il venditore non deve più leggere, se non è già abbonato. */
function senzaLeTreFasce(testo: string, dove: string) {
  for (const parola of ['Base', 'Business', 'Premium', 'Consigliato', 'tutti e tre', 'contattatemi', 'Paga e attiva']) {
    expect(testo, `${dove}: «${parola}»`).not.toContain(parola);
  }
  expect(testo, `${dove}: canoni delle fasce`).not.toMatch(/200,00|300,00/);
  expect(testo, `${dove}: primo mese a metà`).not.toMatch(/primo mese 50|primo mese costa la metà/);
}

const NUMERO = '393401234567';
let numeroPrima: string | undefined;

beforeEach(() => {
  stato.slug = 'foto-video';
  stato.preventivo = vetrina();
  stato.inVetrina = false;
  stato.mutazioni = 0;
  numeroPrima = process.env.NEXT_PUBLIC_WHATSAPP_NUMBER;
  process.env.NEXT_PUBLIC_WHATSAPP_NUMBER = NUMERO;
});
afterEach(() => {
  for (const r of accesi.splice(0)) act(() => r.unmount());
  document.body.innerHTML = '';
  if (numeroPrima === undefined) delete process.env.NEXT_PUBLIC_WHATSAPP_NUMBER;
  else process.env.NEXT_PUBLIC_WHATSAPP_NUMBER = numeroPrima;
});

describe('il riquadro della dashboard', () => {
  it('mostra un abbonamento solo, la versione gratis e WhatsApp: niente Business e Premium', async () => {
    const r = await monta(RiquadroAbbonamento, { posizione: 'cima' });
    const q = r.querySelector('[data-testid="riquadro-abbonamento"]')!;
    expect(q).not.toBeNull();
    expect(q.textContent).toContain(ABBONAMENTO_UNICO);
    expect(q.textContent).toContain(RIGA_VERSIONE_GRATIS);
    senzaLeTreFasce(q.textContent ?? '', 'riquadro');
    expect(q.querySelector('[aria-label="Le tre fasce dell\'abbonamento"]')).toBeNull();
    const wa = q.querySelector<HTMLAnchorElement>(`a[href^="https://wa.me/${NUMERO}"]`);
    expect(wa?.textContent).toContain('WhatsApp');
    expect(decodeURIComponent(wa!.href)).toContain('Pane Quotidiano');
    expect(decodeURIComponent(wa!.href)).toContain('100 € al mese');
  });

  it('anche per un negozio già online senza abbonamento', async () => {
    stato.inVetrina = true;
    const r = await monta(RiquadroAbbonamento, { posizione: 'cima' });
    expect(r.textContent).toContain(ABBONAMENTO_UNICO);
    senzaLeTreFasce(r.textContent ?? '', 'riquadro, negozio online');
  });

  it('chi ha già un abbonamento lo ritrova com’era', async () => {
    stato.preventivo = vetrina({ fascia: 'business', stato: 'active', rinnovoIl: null });
    stato.inVetrina = true;
    const r = await monta(RiquadroAbbonamento, { posizione: 'dopo-numeri' });
    expect(r.textContent).toContain('Il tuo abbonamento Business è attivo');
    expect(r.textContent).not.toContain(ABBONAMENTO_UNICO);
  });
});

describe('la pagina Abbonamento', () => {
  it('niente fasce da spuntare né bottoni che registrano una fascia: un abbonamento solo e WhatsApp', async () => {
    const r = await monta(PaginaAbbonamento);
    expect(r.querySelectorAll('input[type="radio"]')).toHaveLength(0);
    expect(stato.mutazioni).toBe(0);
    expect(r.textContent).toContain(ABBONAMENTO_UNICO);
    expect(r.textContent).toContain(RIGA_VERSIONE_GRATIS);
    senzaLeTreFasce(r.textContent ?? '', 'pagina Abbonamento');
    expect(r.querySelector(`a[href^="https://wa.me/${NUMERO}"]`)).not.toBeNull();
    // Resta detto che sul venduto tramite MyCity c'è la commissione.
    expect(r.textContent).toContain('commissione');
  });

  // 07/12/2026 (collaudo, mutazione M6) — L'offerta su misura è scritta per fascia («col Business»): a chi non è
  // abbonato tornerebbe a mostrare una fascia. Si vede solo a chi l'abbonamento ce l'ha.
  it('a chi non è abbonato non mostra l offerta su misura per fascia', async () => {
    stato.preventivo = { ...vetrina(), offerta: offertaSuMisura({ nome: 'Pane Quotidiano', tipo: 'negozio', dati: { storeLogo: null, storeMedia: [], prodotti: [{ images: [] }], socials: {} } }) };
    const r = await monta(PaginaAbbonamento);
    expect(r.querySelector('#offerta-su-misura')).toBeNull();
    senzaLeTreFasce(r.textContent ?? '', 'pagina Abbonamento con l offerta');
  });

  it('chi è già abbonato vede il suo abbonamento, come prima', async () => {
    stato.preventivo = vetrina({ fascia: 'premium', stato: 'active', rinnovoIl: null });
    const r = await monta(PaginaAbbonamento);
    expect(r.textContent).toContain('Il tuo abbonamento Premium è attivo');
    expect(r.textContent).not.toContain(ABBONAMENTO_UNICO);
  });
});

describe('la pagina di un servizio', () => {
  it('dice che è compreso nell’abbonamento, senza le tre fasce coi prezzi', async () => {
    for (const slug of ['foto-video', 'sito-web', 'social', 'analisi']) {
      stato.slug = slug;
      const r = await monta(PaginaDelServizio);
      expect(r.textContent, slug).toContain(ABBONAMENTO_UNICO);
      senzaLeTreFasce(r.textContent ?? '', slug);
    }
  });
});

describe('il bottone per attivarlo', () => {
  it('col numero vero apre WhatsApp', () => {
    expect(bottonePerAttivare(NUMERO, 'Bar Roma')).toMatchObject({ esterno: true });
    expect(bottonePerAttivare(NUMERO, 'Bar Roma').href).toMatch(/^https:\/\/wa\.me\/393401234567\?text=/);
  });

  // 07/12/2026 (collaudo) — Senza numero (in produzione NEXT_PUBLIC_WHATSAPP_NUMBER non c'è) portava a /seller/help, e
  // il portiere rimanda il negozio in attesa alla dashboard: un vicolo cieco. Adesso la pagina pubblica dei Contatti.
  it('senza numero porta ai Contatti, che il negozio in attesa apre davvero', () => {
    for (const vuoto of [undefined, '', '   ', '393000000000']) {
      expect(bottonePerAttivare(vuoto, 'Bar Roma'), JSON.stringify(vuoto)).toEqual({ href: '/contact', testo: 'Scrivici dai Contatti per attivarlo', esterno: false });
    }
    // Il vicolo cieco di prima: l'Aiuto del pannello, per chi è in attesa, rimanda alla dashboard.
    expect(decidiAccessoArea({ role: 'seller', approved: false, allowed: ['seller', 'admin'], pathname: '/seller/help' } as never)).toMatchObject({ azione: 'rimanda' });
    // I Contatti stanno fuori dal pannello e fuori dal catalogo, dove un account negozio viene rimandato indietro.
    expect(isMarketplaceBrowsePath('/contact')).toBe(false);
  });

  it('senza numero, la pagina Abbonamento manda ai Contatti', async () => {
    delete process.env.NEXT_PUBLIC_WHATSAPP_NUMBER;
    const r = await monta(PaginaAbbonamento);
    const bottone = [...r.querySelectorAll('a')].find((a) => /per attivarlo/.test(a.textContent ?? ''));
    expect(bottone?.getAttribute('href')).toBe('/contact');
  });
});

describe('il messaggio su WhatsApp', () => {
  it('porta il nome dell’attività solo se il negozio l’ha scritto, e allora niente email', async () => {
    const { messaggioPerAttivare } = await import('@/lib/agenzia/abbonamento-unico');
    expect(messaggioPerAttivare('Bar Roma')).toBe('Ciao, sono Bar Roma: vorrei attivare l’abbonamento MyCity da 100 € al mese.');
    expect(messaggioPerAttivare('Bar Roma', 'forno@esempio.it')).toBe('Ciao, sono Bar Roma: vorrei attivare l’abbonamento MyCity da 100 € al mese.');
    // Chi si è iscritto con le sole spunte non ha un nome: il preventivo mette «La tua attività», che non è un nome.
    for (const senza of [null, '', '  ', 'La tua attività']) {
      expect(messaggioPerAttivare(senza), String(senza)).toBe('Ciao, vorrei attivare l’abbonamento MyCity da 100 € al mese.');
    }
  });

  // 07/12/2026 (collaudo) — Senza nome e senza telefono obbligatorio, Nicola non sapeva chi gli scriveva.
  it('senza nome porta l’email dell’account, e nient’altro', async () => {
    const { messaggioPerAttivare } = await import('@/lib/agenzia/abbonamento-unico');
    for (const senza of [null, '', 'La tua attività']) {
      expect(messaggioPerAttivare(senza, ' forno@esempio.it ')).toBe(
        'Ciao, vorrei attivare l’abbonamento MyCity da 100 € al mese. Mi sono iscritto con l’email forno@esempio.it.',
      );
    }
    // Un'email che non è un'email non si scrive.
    for (const storta of ['', 'non-una-email', 'a b@c.it', null]) {
      expect(messaggioPerAttivare(null, storta), String(storta)).toBe('Ciao, vorrei attivare l’abbonamento MyCity da 100 € al mese.');
    }
  });

  it('il bottone del pannello porta l’email del negozio senza nome dentro il link WhatsApp', async () => {
    stato.preventivo = { ...vetrina(), attivita: 'La tua attività', email: 'forno@esempio.it' };
    const r = await monta(PaginaAbbonamento);
    const wa = r.querySelector<HTMLAnchorElement>(`a[href^="https://wa.me/${NUMERO}"]`);
    expect(decodeURIComponent(wa!.href).replace(/^.*\?text=/, '')).toBe(
      'Ciao, vorrei attivare l’abbonamento MyCity da 100 € al mese. Mi sono iscritto con l’email forno@esempio.it.',
    );
  });
});
