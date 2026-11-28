/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, createElement, type ComponentType } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { accendi, clicca } from './aiuti/schermo';
import { testoVisibile } from './aiuti/monta-componente';

/**
 * Onda 3 (R19-004) — RISALVARE LO STESSO INDIRIZZO RIFÀ LA RICERCA DELLA POSIZIONE.
 *
 * Luisa aveva salvato il suo indirizzo prima del 26/11, quando la ricerca era a testo libero: le
 * coordinate in rubrica sono quelle di una via omonima a Podenzano, e la cassa le dice «troppo
 * lontano». Risalvava l'indirizzo (stesso testo, magari cambiando il telefono): la rubrica teneva le
 * coordinate di prima senza chiedere niente, e restava fuori zona per sempre.
 * Adesso la ricerca si rifà; le coordinate di prima restano solo se la ricerca non risponde o non
 * trova niente. Banco preso da riparazione-r03-rubrica-via-nuova.test.tsx (react-query vero).
 */

type Esito = { data: unknown; error: { message: string } | null };
type Op = { tabella: string; azione: string; valori?: unknown; filtri: Array<[string, unknown]> };
const stato: {
  esiti: Record<string, (op: Op) => Esito>;
  ops: Op[];
  toast: Array<{ tipo: string; testo: string }>;
} = { esiti: {}, ops: [], toast: [] };

function costruttore(tabella: string) {
  const op: Op = { tabella, azione: 'select', filtri: [] };
  const esito = () => (stato.esiti[tabella] ?? (() => ({ data: [], error: null })))(op);
  const q: Record<string, unknown> = {};
  for (const m of ['select', 'order', 'limit', 'or']) q[m] = () => q;
  q.eq = (c: string, v: unknown) => { op.filtri.push([`eq:${c}`, v]); return q; };
  q.neq = (c: string, v: unknown) => { op.filtri.push([`neq:${c}`, v]); return q; };
  q.insert = (v: unknown) => { op.azione = 'insert'; op.valori = v; return q; };
  q.update = (v: unknown) => { op.azione = 'update'; op.valori = v; return q; };
  q.delete = () => { op.azione = 'delete'; return q; };
  q.single = async () => { stato.ops.push({ ...op }); return esito(); };
  q.maybeSingle = q.single;
  q.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => {
    stato.ops.push({ ...op });
    return Promise.resolve(esito()).then(ok, ko);
  };
  return q;
}

vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: 'u-1', email: 'luisa@example.com' } }, error: null }) },
    from: (t: string) => costruttore(t),
  },
}));
vi.mock('next/navigation', () => {
  const rotta = { push: () => {}, replace: () => {}, refresh: () => {}, back: () => {}, prefetch: () => {} };
  return { useRouter: () => rotta };
});
vi.mock('next/link', async () => {
  const { createElement: ce } = await import('react');
  return {
    default: function Collegamento({ href, children, ...resto }: { href: unknown; children?: unknown } & Record<string, unknown>) {
      return ce('a', { ...resto, href: String(href) }, children as never);
    },
  };
});
vi.mock('next-intl', () => ({ useTranslations: () => (chiave: string) => chiave }));
vi.mock('sonner', () => {
  const r = (tipo: string) => (testo: string) => { stato.toast.push({ tipo, testo }); };
  return { toast: { success: r('success'), error: r('error'), info: r('info') } };
});
vi.mock('@/lib/analytics/events', () => ({ trackErrorShown: () => {}, trackReferralSent: () => {} }));

async function aspetta() {
  for (let i = 0; i < 10; i++) {
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  }
}

function conQuery(Pagina: ComponentType) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return function Avvolta() {
    return createElement(QueryClientProvider, { client }, createElement(Pagina));
  };
}

const PODENZANO = { lat: 44.955, lng: 9.684 };
const IN_CENTRO = { lat: 45.0498, lng: 9.6985 };
const SALVATO = {
  id: 'a-1', label: 'Casa', full_name: 'Luisa', phone: '3', address: 'Via Emilia Pavese 10', city: 'Piacenza', zip: '29121',
  notes: null, lat: PODENZANO.lat, lng: PODENZANO.lng, is_default: true,
};

function rispondeLaRicerca(codice: number, corpo: unknown) {
  (globalThis as Record<string, unknown>).fetch = async () => new Response(JSON.stringify(corpo), { status: codice });
}

/** Apre «modifica» sull'indirizzo salvato e lo salva senza cambiare il testo. */
async function risalva() {
  stato.esiti.user_addresses = (op) => (op.azione === 'select' ? { data: [SALVATO], error: null } : { data: null, error: null });
  const { default: Pagina } = await import('@/app/profile/addresses/page');
  const s = accendi(conQuery(Pagina as ComponentType));
  await aspetta();
  const modifica = Array.from(s.radice.querySelectorAll('button')).find((b) => testoVisibile(b).includes('edit'))!;
  s.agisci(() => clicca(modifica));
  await aspetta();
  const form = s.radice.querySelector('form')!;
  s.agisci(() => { form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })); });
  await aspetta();
  s.smonta();
  return stato.ops.find((o) => o.azione === 'update' && (o.valori as { address?: string })?.address)?.valori as Record<string, unknown>;
}

beforeEach(() => {
  stato.esiti = {};
  stato.ops = [];
  stato.toast = [];
});

describe('R19-004 · risalvare lo stesso indirizzo corregge la posizione vecchia', () => {
  it('IL CASO DELLA VOCE — stesso testo, la ricerca di oggi lo trova in centro: si salvano le coordinate nuove', async () => {
    rispondeLaRicerca(200, IN_CENTRO);
    const scritto = await risalva();
    expect(scritto.address).toBe(SALVATO.address);
    expect({ lat: scritto.lat, lng: scritto.lng }, 'restano le coordinate della ricerca vecchia').toEqual(IN_CENTRO);
  });

  it('la ricerca non risponde (servizio giù): si salva con le coordinate di prima, senza errori', async () => {
    rispondeLaRicerca(503, { lat: null, lng: null, error: 'servizio_non_disponibile' });
    const scritto = await risalva();
    expect({ lat: scritto.lat, lng: scritto.lng }).toEqual(PODENZANO);
    expect(stato.toast.some((t) => t.tipo === 'error')).toBe(false);
  });

  it('troppe richieste (429): si salva con le coordinate di prima, il modulo non resta bloccato', async () => {
    rispondeLaRicerca(429, { lat: null, lng: null, error: 'rate_limited' });
    const scritto = await risalva();
    expect(scritto, 'il 429 ha bloccato il salvataggio dello stesso indirizzo').toBeDefined();
    expect({ lat: scritto.lat, lng: scritto.lng }).toEqual(PODENZANO);
    expect(stato.toast.some((t) => t.tipo === 'success')).toBe(true);
  });

  it('la ricerca non trova niente: restano le coordinate di prima', async () => {
    rispondeLaRicerca(200, { lat: null, lng: null });
    const scritto = await risalva();
    expect({ lat: scritto.lat, lng: scritto.lng }).toEqual(PODENZANO);
  });
});
