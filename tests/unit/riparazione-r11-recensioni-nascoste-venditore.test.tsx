/**
 * @vitest-environment jsdom
 */
/**
 * La scheda del venditore sotto il prodotto legge store_reviews dal browser. La regola di lettura
 * (999zo) lascia all'amministratore anche le recensioni nascoste dallo staff: la media e il numero
 * le contavano. Qui un database finto «da amministratore»: restituisce anche le nascoste se la
 * richiesta non chiede nascosta_il vuoto. Il ripiego senza filtro scatta solo se manca la colonna.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const mondo = vi.hoisted(() => ({
  righe: [] as Array<{ rating: number; nascosta_il: string | null }>,
  colonnaAssente: false,
  codiceErrore: '42703',
}));
const { domanda } = vi.hoisted(() => {
  const domanda = (tabella: string) => {
    let soloVisibili = false;
    const b = {
      select: () => b,
      eq: () => b,
      is: (c: string, v: unknown) => { if (c === 'nascosta_il' && v === null) soloVisibili = true; return b; },
      maybeSingle: () => b,
      then: (ok: (x: unknown) => unknown, ko?: (e: unknown) => unknown) => {
        let esito: unknown;
        if (tabella === 'store_reviews') {
          if (soloVisibili && mondo.colonnaAssente) {
            esito = { data: null, error: { code: mondo.codiceErrore, message: mondo.codiceErrore === '42703' ? 'column store_reviews.nascosta_il does not exist' : 'permission denied for table store_reviews' } };
          } else {
            const righe = soloVisibili ? mondo.righe.filter((r) => !r.nascosta_il) : mondo.righe;
            esito = { data: righe.map((r) => ({ rating: r.rating })), error: null };
          }
        } else esito = { data: { store_logo: null, created_at: null }, error: null };
        return Promise.resolve(esito).then(ok, ko);
      },
    };
    return b;
  };
  return { domanda };
});

vi.mock('@/lib/supabase/client', () => ({ supabase: { from: (t: string) => domanda(t) } }));
vi.mock('@/components/hooks/useFollowStore', () => ({
  useFollowStore: () => ({ isFollowing: false, followerCount: 0, statoLetto: 'letto', contoLetto: false, toggle: { mutate: () => undefined } }),
}));
vi.mock('next/image', () => ({ default: () => null }));

import { SellerCard } from '@/components/products/SellerCard';

let radice: Root | null = null;
let nodo: HTMLElement | null = null;
afterEach(() => {
  act(() => radice?.unmount());
  nodo?.remove();
  radice = null; nodo = null;
  mondo.righe = []; mondo.colonnaAssente = false; mondo.codiceErrore = '42703';
});

async function monta() {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  nodo = document.createElement('div');
  document.body.appendChild(nodo);
  radice = createRoot(nodo);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    radice!.render(createElement(QueryClientProvider, { client: qc }, createElement(SellerCard, { sellerId: 's-1', storeName: 'Negozio' })));
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  return nodo.textContent ?? '';
}

describe('scheda venditore e recensioni nascoste', () => {
  it('media e numero non contano le recensioni nascoste, anche se il database le restituisce', async () => {
    mondo.righe = [
      { rating: 5, nascosta_il: null },
      { rating: 5, nascosta_il: null },
      { rating: 1, nascosta_il: '2026-12-01T10:00:00Z' },
    ];
    const testo = await monta();
    expect(testo).toContain('5.0');
    expect(testo).toContain('(2)');
    expect(testo).not.toContain('(3)');
  });

  it('senza la colonna (42703) si legge come prima, senza filtro', async () => {
    mondo.colonnaAssente = true;
    mondo.righe = [{ rating: 4, nascosta_il: null }, { rating: 2, nascosta_il: null }];
    const testo = await monta();
    expect(testo).toContain('3.0');
    expect(testo).toContain('(2)');
  });

  it('con un altro errore il ripiego non scatta: nessuna valutazione, non una media sbagliata', async () => {
    mondo.colonnaAssente = true;
    mondo.codiceErrore = '42501';
    mondo.righe = [{ rating: 5, nascosta_il: null }];
    const testo = await monta();
    expect(testo).not.toContain('5.0');
  });
});
