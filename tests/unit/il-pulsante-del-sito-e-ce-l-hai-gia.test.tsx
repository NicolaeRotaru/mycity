/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * 10/12/2026 (collaudo del pulsante «Genera il mio sito») — CHI UN SITO SUO CE L'HA GIÀ NON VEDE IL PULSANTE.
 *
 * Nella pagina «Sito web», a chi ha già un sito suo la pagina dice «Questo ce l'hai già» e manda all'Aiuto per
 * rifarlo. Il pulsante sopra diceva il contrario: «Genera il mio sito». Qui si monta la pagina vera
 * (app/seller/servizi/[servizio]/page.tsx) con la vetrina di Pane Quotidiano, col sito e senza.
 * Ricollaudo del 10/12: il riquadro si nasconde solo se non ha niente da dire; una corsa in corso o un sito del
 * pulsante online restano visibili anche col sito nella vetrina.
 */

const stato = vi.hoisted(() => ({ preventivo: null as unknown, sito: {} as Record<string, unknown>, vetrina: 'letta' as 'letta' | 'in_lettura' | 'guasta' }));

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
    profile: { id: 's-1', role: 'seller', store_name: 'Pane Quotidiano', is_approved: true },
    userEmail: 'p@p.it', isAuthenticated: true, isSeller: true,
  }),
}));
vi.mock('@/components/hooks/useBottomSheetA11y', () => ({ useBottomSheetA11y: () => undefined }));
// La rotella di caricamento vuole le traduzioni: qui basta che ci sia.
vi.mock('@/components/ui/LoadingState', () => ({ LoadingState: () => null }));

import { costruisciPreventivo, leggiImpostazioniAgenzia } from '@/lib/agenzia/preventivo';
import { MOTIVI } from '@/lib/agenzia/sito-dal-pulsante-pagina';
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

beforeEach(() => { stato.preventivo = vetrina(null); stato.sito = {}; stato.vetrina = 'letta'; });
afterEach(() => {
  for (const r of accesi.splice(0)) act(() => r.unmount());
  document.body.innerHTML = '';
});

describe('il pulsante del sito e «Questo ce l’hai già»', () => {
  it('senza un sito suo: il riquadro «Genera il mio sito» c’è', async () => {
    const r = await monta();
    expect(r.querySelector('[data-testid="genera-il-sito"]')).not.toBeNull();
    expect(r.textContent).not.toContain('Questo ce l');
  });

  it('col sito suo: «Questo ce l’hai già» e l’Aiuto, e nessun pulsante «Genera il mio sito» sopra', async () => {
    stato.preventivo = vetrina('https://panequotidiano.it');
    const r = await monta();
    expect(r.textContent).toContain('Questo ce l');
    expect(r.querySelector('a[href="/seller/help"]')).not.toBeNull();
    expect(r.querySelector('[data-testid="genera-il-sito"]')).toBeNull();
    expect(r.textContent).not.toContain('Genera il mio sito');
  });

  // Ricollaudo del 10/12: la pagina non montava il riquadro a chi ha un sito suo, e chi aveva una corsa del pulsante
  // in corso o un sito del pulsante online perdeva il suo stato appena il sito finiva nella vetrina.
  it('col sito suo ma una corsa del pulsante in corso: il riquadro resta, con l’attesa', async () => {
    stato.preventivo = vetrina('https://panequotidiano.it');
    stato.sito = { stato: 'in_corso' };
    const r = await monta();
    expect(r.querySelector('[data-testid="genera-il-sito"]')).not.toBeNull();
    expect(r.textContent).toContain('Il tuo sito è in preparazione');
  });

  // Ricollaudo del 10/12 (B1-b): con la corsa finita senza sito, il negozio deve leggere il motivo e poter riprovare.
  it.each([
    ['errore', MOTIVI.fuoriTempo],
    ['da_collegare', MOTIVI.nonPartito],
  ])('col sito suo e la corsa del pulsante in «%s»: il riquadro resta, col motivo e «Riprova»', async (corsa, motivo) => {
    stato.preventivo = vetrina('https://panequotidiano.it');
    stato.sito = { stato: corsa, motivo };
    const r = await monta();
    const riquadro = r.querySelector('[data-testid="genera-il-sito"]');
    expect(riquadro).not.toBeNull();
    expect(riquadro?.textContent).toContain(motivo);
    expect(Array.from(riquadro?.querySelectorAll('button') ?? []).map((b) => b.textContent)).toContain('Riprova');
  });

  it('col sito suo e un sito del pulsante online: il riquadro resta, col link', async () => {
    const indirizzo = 'https://www.mycity-marketplace.com/sito/pane-quotidiano-a1b2c3';
    stato.preventivo = vetrina(indirizzo);
    stato.sito = { stato: 'pronto', online: true, indirizzo, conto: { usati: 1, tetto: 10, rimasti: 9, oggiCePosto: true } };
    const r = await monta();
    expect(r.querySelector('[data-testid="genera-il-sito"]')).not.toBeNull();
    expect(r.querySelector(`[data-testid="genera-il-sito"] a[href="${indirizzo}"]`)).not.toBeNull();
    // Quinto collaudo (M5): sotto «Rifai il sito» la pagina non manda più all'Aiuto per rifarlo.
    expect(r.textContent).toContain('Questo ce l');
    expect(r.textContent).toContain('Se vuoi rifarlo, lo fai dal riquadro qui sopra.');
    expect(r.querySelector('a[href="/seller/help"]')).toBeNull();
  });

  // Quinto collaudo: il riquadro si mostrava per un attimo prima della vetrina («Genera il mio sito», poi spariva).
  it('mentre la vetrina si legge, il riquadro non si mostra', async () => {
    stato.vetrina = 'in_lettura';
    const r = await monta();
    expect(r.querySelector('[data-testid="genera-il-sito"]')).toBeNull();
    expect(r.textContent).not.toContain('Genera il mio sito');
  });

  it('la vetrina che non si legge: prudenza, nessun invito a generare il sito', async () => {
    stato.vetrina = 'guasta';
    const r = await monta();
    expect(r.querySelector('[data-testid="genera-il-sito"]')).toBeNull();
    expect(r.textContent).toContain('Non sono riuscito a leggere la tua vetrina');
  });

  it('la vetrina che non si legge, ma una corsa del pulsante in corso: il riquadro resta', async () => {
    stato.vetrina = 'guasta';
    stato.sito = { stato: 'in_corso' };
    const r = await monta();
    expect(r.querySelector('[data-testid="genera-il-sito"]')).not.toBeNull();
  });
});
