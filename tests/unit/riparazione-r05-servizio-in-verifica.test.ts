/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * R05 — Nella pagina di un servizio il riquadro «Questo ce l'hai già» non manda all'Aiuto chiuso il negozio in verifica.
 *
 * Casi (dato → atteso), con la pagina vera e un sito già nella vetrina:
 *  · negozio approvato → il link porta all'Aiuto del pannello;
 *  · negozio in verifica → il link porta ai contatti pubblici, che il portiere lascia aprire.
 */

const stato = vi.hoisted(() => ({ preventivo: null as unknown, sito: {} as Record<string, unknown>, vetrina: 'letta' as 'letta' | 'in_lettura' | 'guasta', approvato: true }));

vi.mock('next/navigation', () => ({
  usePathname: () => '/seller/servizi/sito-web',
  useParams: () => ({ servizio: 'sito-web' }),
  notFound: () => { throw new Error('NEXT_NOT_FOUND'); },
  useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined }),
}));
vi.mock('next/link', async () => {
  const { createElement: ce } = await import('react');
  return { default: ({ href, children, ...r }: Record<string, unknown>) => ce('a', { href: String(href), ...r }, children as never) };
});
vi.mock('@tanstack/react-query', () => ({
  useQuery: (o: { queryKey: readonly unknown[] }) => {
    if (o.queryKey[1] === 'preventivo-agenzia') {
      if (stato.vetrina === 'in_lettura') return { data: undefined, isLoading: true, isError: false, refetch: () => undefined };
      if (stato.vetrina === 'guasta') return { data: undefined, isLoading: false, isError: true, refetch: () => undefined };
      return { data: stato.preventivo, isLoading: false, isError: false, refetch: () => undefined };
    }
    // Il riquadro del pulsante: acceso e premibile, come per un negozio approvato senza sito del pulsante.
    if (o.queryKey[1] === 'sito-generato') {
      return {
        data: {
          errore: null,
          stato: {
            acceso: true, puoGenerare: true, perche: null, stato: 'nessuno', online: false, indirizzo: null, onlineDal: null,
            motivo: null, abbonato: false, pagine: 5, conto: { usati: 0, tetto: 10, rimasti: 10, oggiCePosto: true },
            ...stato.sito,
          },
        },
        isLoading: false,
      };
    }
    return { data: undefined, isLoading: false };
  },
  useMutation: () => ({ mutate: () => undefined, isPending: false }),
  useQueryClient: () => ({ setQueryData: () => undefined, invalidateQueries: () => undefined }),
}));
vi.mock('sonner', () => ({ toast: { success: () => undefined, error: () => undefined } }));
vi.mock('@/lib/supabase/client', () => ({ supabase: { auth: { signOut: async () => ({}) }, from: () => ({}), rpc: async () => ({ data: null }) } }));
vi.mock('@/components/hooks/useProfile', () => ({
  useProfile: () => ({
    profile: { id: 's-1', role: 'seller', store_name: 'Pane Quotidiano', is_approved: stato.approvato },
    userEmail: 'p@p.it', isAuthenticated: true, isSeller: true,
  }),
}));
vi.mock('@/components/hooks/useBottomSheetA11y', () => ({ useBottomSheetA11y: () => undefined }));
// La rotella di caricamento vuole le traduzioni: qui basta che ci sia.
vi.mock('@/components/ui/LoadingState', () => ({ LoadingState: () => null }));

import { costruisciPreventivo, leggiImpostazioniAgenzia } from '@/lib/agenzia/preventivo';
import { decidiAccessoArea } from '@/lib/auth/decisione-portiere';
import PaginaDelServizio from '@/app/seller/servizi/[servizio]/page';

const accesi: Root[] = [];
async function monta() {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  const radice = document.createElement('div');
  document.body.appendChild(radice);
  const root = createRoot(radice);
  accesi.push(root);
  await act(async () => { root.render(createElement(PaginaDelServizio)); });
  return radice;
}

/** La vetrina di Pane Quotidiano, col sito suo (`website`) o senza. */
const vetrina = (website: string | null) => costruisciPreventivo({
  idAttivita: 'a1b2c3', nomeAttivita: 'Pane Quotidiano', tipoAttivita: 'negozio',
  dati: { storeLogo: null, storeMedia: [{ type: 'image', url: 'https://x/1.jpg' }], prodotti: [{ images: ['a.jpg'] }], socials: website ? { instagram: 'pane', website } : { instagram: 'pane' } },
  impostazioni: leggiImpostazioniAgenzia({}), adesso: new Date('2026-12-10T10:00:00Z'), attivo: null,
});

beforeEach(() => { stato.preventivo = vetrina('https://panequotidiano.it'); stato.sito = {}; stato.vetrina = 'letta'; stato.approvato = true; });
afterEach(() => {
  for (const r of accesi.splice(0)) act(() => r.unmount());
  document.body.innerHTML = '';
});

/** Il portiere lascia entrare questo negozio dove porta il link? Fuori da /seller non c'è portiere. */
const siApre = (href: string, approvato: boolean) =>
  !href.startsWith('/seller') || decidiAccessoArea({ role: 'seller', approved: approvato, allowed: ['seller', 'admin'], pathname: href }).azione === 'entra';

describe('«Questo ce l’hai già»: dove porta il link', () => {
  it('negozio approvato: l’Aiuto del pannello', async () => {
    const r = await monta();
    expect(r.textContent).toContain('Questo ce l');
    const href = r.querySelector('section a')!.getAttribute('href')!;
    expect(href).toBe('/seller/help');
    expect(siApre(href, true)).toBe(true);
  });

  it('negozio in verifica: un link che il portiere gli apre, non l’Aiuto', async () => {
    stato.approvato = false;
    const r = await monta();
    expect(r.textContent).toContain('Questo ce l');
    expect(r.querySelector('a[href="/seller/help"]')).toBeNull();
    const href = r.querySelector('section a')!.getAttribute('href')!;
    expect(siApre(href, false)).toBe(true);
    expect(r.textContent).not.toContain('dall’Aiuto');
  });
});
