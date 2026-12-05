/**
 * @vitest-environment jsdom
 */
/**
 * R03 — Il negoziante entrato gratis riapre il link: non deve leggere che l'abbonamento si paga in contanti.
 *
 * Chi sceglie «Solo MyCity» accetta con `fascia_scelta` vuota e nessuna riga in abbonamenti_servizi. Quando riapre il
 * link, la conferma lo manda alla pagina dell'abbonamento della demo (app/preventivo/[codice]/page.tsx). Lì, nel ramo
 * «accettato», il riquadro dei contanti diceva «L’abbonamento  si paga in contanti…» anche a lui, col nome vuoto.
 *
 * Casi (dato → atteso):
 *  · accettato gratis (fascia vuota, nessun abbonamento) → «gratis», niente «si paga in contanti», niente «L’abbonamento»;
 *  · accettato col Business, non ancora attivo → «L’abbonamento Business si paga in contanti» (chi paga lo legge ancora);
 *  · Business sbloccato in contanti → «si paga in contanti, di persona, al primo servizio»;
 *  · la conferma col preventivo accettato rimanda alla pagina dell'abbonamento.
 * La pagina è quella vera; finti solo la lettura del link, il database e la navigazione.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';

const CODICE = 'b'.repeat(64);

const stato = vi.hoisted(() => ({
  pc: null as null | Record<string, unknown>,
  righe: [] as { origine?: string | null }[],
}));

vi.mock('next/navigation', () => ({
  notFound: () => { throw new Error('NEXT_NOT_FOUND'); },
  redirect: (url: string) => { throw new Error(`NEXT_REDIRECT ${url}`); },
  usePathname: () => '/',
  useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined }),
}));
vi.mock('next/link', async () => {
  const { createElement } = await import('react');
  return { default: ({ href, children, ...r }: Record<string, unknown>) => createElement('a', { href: String(href), ...r }, children as never) };
});
vi.mock('@/lib/logger', () => ({ logger: { error: () => undefined, warn: () => undefined, info: () => undefined } }));
vi.mock('@/lib/agenzia/demo-dal-link', () => ({
  leggiDemoDalLink: async () => ({ tipo: 'accettato', pc: stato.pc }),
}));
vi.mock('@/lib/supabase/server', () => {
  const q = {
    select: () => q, eq: () => q, in: () => q, gte: () => q,
    limit: async () => ({ data: stato.righe, error: null }),
    maybeSingle: async () => ({ data: null, error: null }),
  };
  return { getAdminSupabase: () => ({ from: () => q }) };
});

import PreventivoDemo from '@/app/preventivo/[codice]/(demo)/abbonamento/page';
import ConfermaDalLink from '@/app/preventivo/[codice]/page';

const params = () => Promise.resolve({ codice: CODICE });
const cerca = () => Promise.resolve({});

async function testo(): Promise<string> {
  const el = (await PreventivoDemo({ params: params(), searchParams: cerca() })) as ReactElement;
  const div = document.createElement('div');
  div.innerHTML = renderToStaticMarkup(el);
  return div.textContent ?? '';
}

beforeEach(() => {
  stato.righe = [];
  stato.pc = null;
});

describe('il link riaperto dopo l accettazione: i contanti solo a chi ha un abbonamento', () => {
  it('entrato gratis con «Solo MyCity»: niente «si paga in contanti», dice che è su MyCity gratis', async () => {
    stato.pc = { sellerId: 's-1', stato: 'accettato', fasciaScelta: null, nomeAttivita: 'Fioraio di Piacenza', soloMyCity: true, suMyCity: true };
    const t = await testo();
    expect(t).not.toContain('si paga in contanti');
    expect(t).not.toContain('L’abbonamento');
    expect(t).toContain('gratis');
  });

  it('accettato col Business, non ancora attivo: legge ancora che l abbonamento si paga in contanti', async () => {
    stato.pc = { sellerId: 's-2', stato: 'accettato', fasciaScelta: 'business', nomeAttivita: 'Ora del Gusto' };
    const t = await testo();
    expect(t).toContain('L’abbonamento Business si paga in contanti, di persona: ti contattiamo noi per fissare l’inizio.');
    expect(t).not.toContain('Sei su MyCity gratis');
  });

  it('Business sbloccato in contanti: i contanti si ritirano al primo servizio', async () => {
    stato.pc = { sellerId: 's-3', stato: 'accettato', fasciaScelta: 'business', nomeAttivita: 'Ora del Gusto' };
    stato.righe = [{ origine: 'contanti' }];
    const t = await testo();
    expect(t).toContain('Il tuo abbonamento è attivo');
    expect(t).toContain('L’abbonamento Business si paga in contanti, di persona, al primo servizio');
  });

  it('la conferma col preventivo già accettato rimanda alla pagina dell abbonamento', async () => {
    stato.pc = { sellerId: 's-1', stato: 'accettato', fasciaScelta: null, nomeAttivita: 'Fioraio di Piacenza', soloMyCity: true, suMyCity: true };
    let messaggio = 'nessun errore';
    try { await ConfermaDalLink({ params: params(), searchParams: Promise.resolve({}) }); } catch (e) { messaggio = (e as Error).message; }
    expect(messaggio).toBe(`NEXT_REDIRECT /preventivo/${CODICE}/abbonamento`);
  });
});
