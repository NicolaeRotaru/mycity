/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, createElement, type ComponentType } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { accendi, clicca } from './aiuti/schermo';
import { testoVisibile } from './aiuti/monta-componente';

/**
 * R08-009 — Se la lettura degli indirizzi cade, la rubrica non dice «nessun indirizzo»:
 * mostra l'errore con «Riprova». Una rubrica davvero vuota resta com'era.
 */

type Esito = { data: unknown; error: { message: string } | null };
type Op = { tabella: string; azione: string; valori?: unknown; filtri: Array<[string, unknown]> };
const stato: {
  esiti: Record<string, (op: Op) => Esito>;
  ops: Op[];
  toast: Array<{ tipo: string; testo: string }>;
  spinte: string[];
} = { esiti: {}, ops: [], toast: [], spinte: [] };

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
    auth: { getUser: async () => ({ data: { user: { id: 'u-1', email: 'anna@example.com' } }, error: null }) },
    from: (t: string) => costruttore(t),
  },
}));
vi.mock('next/navigation', () => {
  const rotta = { push: (u: string) => { stato.spinte.push(u); }, replace: () => {}, refresh: () => {}, back: () => {}, prefetch: () => {} };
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
vi.mock('@/lib/funzioni-al-lancio', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  INVITI_E_PUNTI_ACCESI: true,
  CLASSIFICA_INVITI_ACCESA: true,
}));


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

beforeEach(() => {
  stato.esiti = {};
  stato.ops = [];
  stato.toast = [];
  stato.spinte = [];
  (globalThis as Record<string, unknown>).fetch = async () => new Response(JSON.stringify({ lat: null, lng: null }), { status: 200 });
});

const VIA_ROMA = { id: 'a-1', label: 'Casa', full_name: 'Anna', phone: '3', address: 'Via Roma 1', city: 'Piacenza', zip: '29121', notes: null, lat: null, lng: null, is_default: true };

async function apri() {
  const { default: Pagina } = await import('@/app/profile/addresses/page');
  const s = accendi(conQuery(Pagina as ComponentType));
  await aspetta();
  return s;
}

describe('R08-009 — la lettura caduta non è una rubrica vuota', () => {
  it('lettura caduta: messaggio d\'errore e Riprova, niente rubrica vuota, ma «Aggiungi indirizzo» resta', async () => {
    stato.esiti.user_addresses = () => ({ data: null, error: { message: 'timeout' } });
    const s = await apri();
    const testo = testoVisibile(s.radice);
    expect(testo).toContain('Non riusciamo a leggere i tuoi indirizzi');
    expect(Array.from(s.radice.querySelectorAll('button')).some((b) => testoVisibile(b).includes('retry'))).toBe(true);
    expect(testo, 'con la lettura caduta deve restare la strada per aggiungere').toContain('Aggiungi indirizzo');
    expect(testo).not.toMatch(/nessun indirizzo/i);
    s.smonta();
  });

  it('Riprova rilegge: se la seconda lettura riesce, compaiono gli indirizzi', async () => {
    let chiamate = 0;
    stato.esiti.user_addresses = () => (++chiamate === 1 ? { data: null, error: { message: 'timeout' } } : { data: [VIA_ROMA], error: null });
    const s = await apri();
    const riprova = Array.from(s.radice.querySelectorAll('button')).find((b) => testoVisibile(b).includes('retry'))!;
    s.agisci(() => clicca(riprova));
    await aspetta();
    expect(testoVisibile(s.radice)).toContain('Via Roma 1');
    expect(testoVisibile(s.radice)).not.toContain('Non riusciamo a leggere');
    s.smonta();
  });

  it('controprova: rubrica davvero vuota, nessun errore e «Aggiungi indirizzo»', async () => {
    stato.esiti.user_addresses = () => ({ data: [], error: null });
    const s = await apri();
    const testo = testoVisibile(s.radice);
    expect(testo).not.toContain('Non riusciamo a leggere');
    expect(testo).toContain('Aggiungi indirizzo');
    s.smonta();
  });
});
