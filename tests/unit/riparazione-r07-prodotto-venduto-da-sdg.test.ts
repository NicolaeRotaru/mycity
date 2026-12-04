import { describe, it, expect, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SDG_SELLER_ID } from '@/lib/products/sdgSeller';
import { FRASE_CONTANTI, PAGAMENTO_ONLINE_SERVIZI } from '@/lib/agenzia/pagamento-servizi';

/**
 * «Venduto da» sulla pagina di un abbonamento di SDG: la controparte è MyCity, i servizi li
 * realizza SDG Agenzia, si pagano in contanti di persona e non c'è consegna. Non la frase della
 * merce («il contratto è tra te e questo negozio, MyCity gestisce pagamento e consegna»).
 * Si rende il riquadro vero, con la vista pubblica che per SDG ha solo l'insegna (migrazione 707).
 */
const stato = vi.hoisted(() => ({ risposta: { data: undefined as unknown, error: null as unknown } }));

vi.mock('@tanstack/react-query', async (importOriginal) => {
  const vero = await importOriginal<typeof import('@tanstack/react-query')>();
  return { ...vero, useQuery: () => stato.risposta };
});
vi.mock('@/lib/supabase/client', () => ({ supabase: {} }));

import { VendutoDa } from '@/components/products/VendutoDa';

const testo = (sellerId: string, storeName: string) =>
  renderToStaticMarkup(createElement(VendutoDa, { sellerId, storeName }))
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');

const FRASE_DELLA_MERCE = 'Il contratto di vendita è tra te e questo negozio';

describe('«Venduto da» per un abbonamento di SDG', () => {
  it('non dice che il contratto è col negozio né che MyCity gestisce pagamento e consegna', () => {
    stato.risposta = { data: { store_name: 'SDG Agenzia' }, error: null };
    const t = testo(SDG_SELLER_ID, 'SDG Agenzia');
    expect(t).not.toContain(FRASE_DELLA_MERCE);
    expect(t).not.toContain('il pagamento e la consegna');
  });

  it('dice che la controparte è MyCity, che realizza SDG Agenzia, che non c\'è consegna e come si paga', () => {
    stato.risposta = { data: { store_name: 'SDG Agenzia' }, error: null };
    const t = testo(SDG_SELLER_ID, 'SDG Agenzia');
    expect(t).toMatch(/Venduto da MyCity/);
    expect(t).toContain('il contratto è tra la tua attività e MyCity');
    expect(t).toContain('SDG Agenzia');
    expect(t).toContain('Non c’è nessuna consegna');
    if (!PAGAMENTO_ONLINE_SERVIZI) expect(t).toContain(FRASE_CONTANTI);
  });

  it('per un negozio vero il riquadro resta quello della merce', () => {
    stato.risposta = { data: { store_name: 'Forno Rossi', business_vat_number: '01234567890' }, error: null };
    const t = testo('11111111-2222-3333-4444-555555555555', 'Forno Rossi');
    expect(t).toContain('Forno Rossi');
    expect(t).toContain(FRASE_DELLA_MERCE);
  });
});
