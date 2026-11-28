/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement, type ComponentType } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { accendi } from './aiuti/schermo';
import { testoVisibile } from './aiuti/monta-componente';

/**
 * R08-003 (onda 3) — Nel profilo del fattorino il documento d'identità diceva «Verificato» solo
 * perché l'account era approvato: chi da approvato caricava un documento nuovo (fronte, retro o
 * selfie) lo leggeva subito «Verificato», senza che nessuno l'avesse guardato. Ora conta se
 * l'approvazione è venuta dopo il caricamento (l'ora sta nel percorso del file).
 *
 * Il database finto risponde come PostgREST: solo le colonne chieste nella select.
 */

const stato: { profilo: Record<string, unknown> } = { profilo: {} };

function costruttore(tabella: string) {
  let colonne: string[] | null = null;
  const esito = () => {
    if (tabella !== 'profiles') return { data: [], error: null };
    const riga = colonne
      ? Object.fromEntries(colonne.filter((c) => c in stato.profilo).map((c) => [c, stato.profilo[c]]))
      : stato.profilo;
    return { data: riga, error: null };
  };
  const q: Record<string, unknown> = {};
  q.select = (s?: string) => {
    if (typeof s === 'string' && s.trim() !== '*') colonne = s.split(',').map((c) => c.trim()).filter(Boolean);
    return q;
  };
  for (const m of ['eq', 'neq', 'order', 'limit', 'or', 'in', 'gte', 'lte']) q[m] = () => q;
  q.single = async () => esito();
  q.maybeSingle = q.single;
  q.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(esito()).then(ok, ko);
  return q;
}

vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: 'u-1', email: 'marco@example.com' } }, error: null }) },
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
vi.mock('sonner', () => ({ toast: { success: () => {}, error: () => {}, info: () => {}, warning: () => {} } }));
vi.mock('@/components/PushNotificationOptIn', () => ({ default: () => null }));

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
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-28T09:00:00Z'));
});
afterEach(() => vi.useRealTimers());

async function rigaIdentita(profilo: Record<string, unknown>): Promise<string> {
  stato.profilo = profilo;
  const { default: Pagina } = await import('@/app/rider/profile/page');
  const s = accendi(conQuery(Pagina as ComponentType));
  await aspetta();
  const el = Array.from(s.radice.querySelectorAll('p')).find((p) => p.textContent === 'Documento identità')?.closest('div.rounded-lg');
  const testo = el ? testoVisibile(el as HTMLElement) : '';
  s.smonta();
  return testo;
}

const APPROVATO_IL = '2026-11-20T10:00:00.000Z';
const PRIMA = Date.parse('2026-11-18T08:00:00Z'); // caricato prima dell'approvazione
const DOPO = Date.parse('2026-11-27T21:30:00Z'); // caricato la sera di ieri, da approvato

const BASE = {
  id: 'u-1', full_name: 'Marco Verdi', phone: '333', rider_vehicle_type: 'BIKE',
  rider_license_expires_on: null, rider_insurance_expires_on: null, rider_haccp_expires_on: null,
  is_approved: true, approval_status: 'approved', approved_at: APPROVATO_IL,
};

describe('R08-003 — il documento cambiato dopo l’approvazione non è «Verificato»', () => {
  it('approvato, documento caricato la sera dopo l’approvazione: «In attesa di verifica»', async () => {
    const testo = await rigaIdentita({ ...BASE, kyc_id_doc_front_url: `u-1/id_front-${DOPO}.jpg` });
    expect(testo).toContain('In attesa di verifica');
    expect(testo).not.toContain('Verificato');
  });

  it('cambiato solo il retro (o il selfie): anche così il documento è da rivedere', async () => {
    const retro = await rigaIdentita({ ...BASE, kyc_id_doc_front_url: `u-1/id_front-${PRIMA}.jpg`, kyc_id_doc_back_url: `u-1/id_back-${DOPO}.jpg` });
    expect(retro).toContain('In attesa di verifica');
    const selfie = await rigaIdentita({ ...BASE, kyc_id_doc_front_url: `u-1/id_front-${PRIMA}.jpg`, kyc_selfie_url: `u-1/selfie-${DOPO}.png` });
    expect(selfie).toContain('In attesa di verifica');
  });

  it('controprova: il documento caricato prima dell’approvazione resta «Verificato»', async () => {
    const testo = await rigaIdentita({
      ...BASE,
      kyc_id_doc_front_url: `u-1/id_front-${PRIMA}.jpg`,
      kyc_id_doc_back_url: `u-1/id_back-${PRIMA}.jpg`,
      kyc_selfie_url: `u-1/selfie-${PRIMA}.png`,
    });
    expect(testo).toContain('Verificato');
  });

  it('il documento sostituito mentre era in attesa e poi approvato (o riattivato) è «Verificato»', async () => {
    const riattivato = new Date(DOPO + 3_600_000).toISOString();
    const testo = await rigaIdentita({ ...BASE, approved_at: riattivato, kyc_id_doc_front_url: `u-1/id_front-${DOPO}.jpg` });
    expect(testo).toContain('Verificato');
  });

  it('un vecchio link firmato col percorso dentro si legge lo stesso', async () => {
    const firmato = `https://x.supabase.co/storage/v1/object/sign/kyc-docs/u-1/id_front-${DOPO}.jpg?token=abc`;
    const testo = await rigaIdentita({ ...BASE, kyc_id_doc_front_url: firmato });
    expect(testo).toContain('In attesa di verifica');
  });

  it('percorso senza ora o profilo senza approved_at: la lettura di prima («Verificato»)', async () => {
    expect(await rigaIdentita({ ...BASE, kyc_id_doc_front_url: 'u-1/id.jpg' })).toContain('Verificato');
    expect(await rigaIdentita({ ...BASE, approved_at: null, kyc_id_doc_front_url: `u-1/id_front-${DOPO}.jpg` })).toContain('Verificato');
  });
});
