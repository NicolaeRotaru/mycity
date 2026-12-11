/**
 * @vitest-environment jsdom
 */
/**
 * La pagina dove il negozio sceglie l'abbonamento (app/seller/abbonamento/page.tsx) dice che sul venduto resta la
 * commissione (4/12/2026).
 *
 * Prima la pagina diceva «Tutti e tre comprendono tutti i servizi e la vetrina su MyCity» e, prima di «Voglio il …:
 * contattatemi», solo canone, primo mese a metà, disdetta e resoconto: sembrava tutto compreso. Casi (dato → atteso):
 *  · un bar non abbonato apre la pagina → niente «comprendono … la vetrina su MyCity»; nella sezione delle tre fasce,
 *    prima del pulsante, c'è la disdetta (giorni di preavviso del listino) e la commissione col numero della
 *    costante dei conti veri;
 *  · primo mese non scontato → la commissione c'è lo stesso, e non si promette il primo mese a metà.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const stato = vi.hoisted(() => ({ preventivo: null as unknown }));

vi.mock('next/navigation', () => ({
  usePathname: () => '/seller/abbonamento',
  useParams: () => ({}),
  notFound: () => { throw new Error('NEXT_NOT_FOUND'); },
  useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined }),
}));
vi.mock('next/link', async () => {
  const { createElement: ce } = await import('react');
  return { default: ({ href, children, ...r }: Record<string, unknown>) => ce('a', { href: String(href), ...r }, children as never) };
});
vi.mock('@tanstack/react-query', () => ({
  useQuery: (o: { queryKey: readonly unknown[]; enabled?: boolean }) =>
    o.queryKey[1] === 'preventivo-agenzia'
      ? { data: stato.preventivo, isLoading: false, isError: false, status: 'success', refetch: () => undefined }
      : { data: undefined, isLoading: false, isError: false, status: 'success', refetch: () => undefined },
  useMutation: () => ({ mutate: () => undefined, isPending: false }),
  useQueryClient: () => ({ setQueryData: () => undefined, invalidateQueries: () => undefined }),
}));
// R11-004: la pagina ora legge chi è il negozio (approvato o in verifica) da useProfile; qui il profilo non conta.
vi.mock('@/components/hooks/useProfile', () => ({ useProfile: () => ({ profile: null }) }));
vi.mock('sonner', () => ({ toast: { success: () => undefined, error: () => undefined } }));
vi.mock('@/lib/supabase/client', () => ({ supabase: { auth: { signOut: async () => ({}) }, from: () => ({}), rpc: async () => ({ data: null }) } }));

import PaginaAbbonamento from '@/app/seller/abbonamento/page';
import { CONDIZIONI, costruisciPreventivo, leggiImpostazioniAgenzia, type Preventivo } from '@/lib/agenzia/preventivo';
import { COMMISSIONE_PERCENTO } from '@/app/seller/earnings/commissione';

const COMMISSIONE = new RegExp(`vendi tramite MyCity resta la commissione (del |dell')${COMMISSIONE_PERCENTO}%`);
const DISDETTA = `disdici quando vuoi, con ${CONDIZIONI.preavvisoGiorni} giorni di preavviso`;

const accesi: Root[] = [];
async function monta() {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  const radice = document.createElement('div');
  document.body.appendChild(radice);
  const root = createRoot(radice);
  accesi.push(root);
  await act(async () => { root.render(createElement(PaginaAbbonamento)); });
  return radice;
}

const bar = (primoMeseScontato: boolean): Preventivo => costruisciPreventivo({
  idAttivita: 'ffb27a', nomeAttivita: 'PROVA - Bar', tipoAttivita: 'bar',
  dati: { storeLogo: null, storeMedia: [], prodotti: [], socials: null },
  impostazioni: leggiImpostazioniAgenzia({}), adesso: new Date('2026-12-04T10:00:00Z'), attivo: null, primoMeseScontato,
});

/** Vero se `prima` viene prima di `dopo` nella pagina. */
const vienePrima = (prima: Node, dopo: Node) => Boolean(prima.compareDocumentPosition(dopo) & Node.DOCUMENT_POSITION_FOLLOWING);

/** L'ultimo elemento la cui scritta corrisponde: il più interno. */
function elementoCon(r: HTMLElement, cerca: RegExp | string): Element | null {
  const tutti = [...r.querySelectorAll('p, li, span')].filter((e) =>
    typeof cerca === 'string' ? (e.textContent ?? '').includes(cerca) : cerca.test(e.textContent ?? ''));
  return tutti.at(-1) ?? null;
}

beforeEach(() => { stato.preventivo = bar(true); });
afterEach(() => {
  for (const r of accesi.splice(0)) act(() => r.unmount());
  document.body.innerHTML = '';
});

// 07/12/2026 — Dal listino del 06/12 la pagina non fa più scegliere fra Base, Business e Premium: un abbonamento solo,
// che si chiede su WhatsApp (components/seller/AbbonamentoUnico.tsx). La regola di qui resta: prima del bottone
// si leggono disdetta e commissione sul venduto.
describe('la pagina dove il negozio chiede l abbonamento', () => {
  it('non dice più che la vetrina è compresa, e prima del pulsante dice disdetta e commissione', async () => {
    const r = await monta();
    const fasce = r.querySelector('section[aria-labelledby="l-abbonamento"]');
    expect(fasce).not.toBeNull();
    expect(r.textContent).not.toMatch(/comprendono tutti i servizi e la vetrina su MyCity/);
    expect(fasce!.textContent).toMatch(COMMISSIONE);
    expect(fasce!.textContent).toContain(DISDETTA);

    const pulsante = [...r.querySelectorAll('a, button')].find((b) => /WhatsApp|dai Contatti per attivarlo/.test(b.textContent ?? ''));
    expect(pulsante).toBeTruthy();
    const commissione = [...fasce!.querySelectorAll('li')].find((e) => COMMISSIONE.test(e.textContent ?? ''));
    expect(commissione, 'la commissione è fra le condizioni, accanto alla disdetta').toBeTruthy();
    expect(vienePrima(commissione!, pulsante!)).toBe(true);
    expect(vienePrima(elementoCon(r, DISDETTA)!, pulsante!)).toBe(true);
  });

  it('col primo mese non scontato la commissione resta, il primo mese a metà no', async () => {
    stato.preventivo = bar(false);
    const r = await monta();
    const fasce = r.querySelector('section[aria-labelledby="l-abbonamento"]')!;
    expect(fasce.textContent).toMatch(COMMISSIONE);
    expect(fasce.textContent).toContain(DISDETTA);
    expect(fasce.textContent).not.toContain('Il primo mese costa la metà.');
  });
});
