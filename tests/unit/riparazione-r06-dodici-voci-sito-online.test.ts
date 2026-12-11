/**
 * Le dodici voci contano il sito fatto da noi solo se l'ordine lo dà per pronto (online).
 * Casi (dato → atteso):
 *  · indirizzo scritto ma sito non pronto → la voce «sito» non vale;
 *  · indirizzo scritto e sito pronto → la voce «sito» vale.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

type Dati = Record<string, unknown>;
let dati: Record<string, Dati | undefined> = {};

vi.mock('@tanstack/react-query', () => ({
  useQuery: ({ queryKey }: { queryKey: readonly string[] }) => ({ isLoading: false, isError: false, data: dati[queryKey[1]] }),
}));

import { useDodiciVoci } from '@/components/seller/usa-dodici-voci';

function sitoVale(statoSito: string): boolean {
  dati = {
    'preventivo-agenzia': { attivo: null },
    canali: {},
    'dodici-voci': undefined,
    'lavoro-consegnato': { lavoro: null, ordine: { sito: { stato: statoSito, bozza: null, indirizzo: 'https://www.mycity-marketplace.com/sito/bar-rossi-ffb27af9' } } },
  };
  let esito: boolean | null = null;
  function Prova() {
    const s = useDodiciVoci({ moduloSotto: false });
    if (s.pronto) esito = JSON.stringify(s.voci).includes('Il sito che abbiamo fatto per te è online.');
    return null;
  }
  renderToStaticMarkup(createElement(Prova));
  return esito === true;
}

describe('il sito fatto da noi nelle dodici voci', () => {
  beforeEach(() => { dati = {}; });
  it('con l\'indirizzo ma il sito non pronto non vale', () => {
    expect(sitoVale('in_preparazione')).toBe(false);
    expect(sitoVale('lo_stiamo_preparando')).toBe(false);
  });
  it('con il sito pronto vale', () => {
    expect(sitoVale('pronto')).toBe(true);
  });
});
