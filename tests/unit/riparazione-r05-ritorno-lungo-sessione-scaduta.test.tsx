/**
 * @vitest-environment jsdom
 */
/**
 * R05 — SESSIONE SCADUTA SULLA PAGINA DEI TERMINI: CON UNA CASSA LUNGA SI TORNA ALLA CASSA.
 *
 * Chi preme «Continua» con la sessione scaduta va all'accesso con `returnTo` = questa pagina, e
 * dentro `next` c'è la cassa, codificata. La pagina di accesso ripassa `returnTo` da
 * `safeInternalPath`, che oltre i 512 caratteri scarta tutto: una cassa fra circa 447 e 512
 * caratteri (meno, con dei «%xx», perché ogni «%» diventa «%25») finiva sulla home.
 *
 * Qui il giro intero, con la pagina vera: Termini (401) → accesso (`safeInternalPath` come in
 * app/sign-in/page.tsx) → di nuovo Termini (accettati) → dove si arriva.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { safeInternalPath } from '@/lib/safe-redirect';

const stato = vi.hoisted(() => ({ cerca: '', sostituiti: [] as string[] }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: (dove: string) => stato.sostituiti.push(dove), push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(stato.cerca),
}));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import AccettaCondizioniPage from '@/app/accetta-condizioni/page';

const SITO = 'https://mycity.test';

/** Monta la pagina con questa query, spunta, preme «Continua» con questa risposta: dove porta. */
async function accetta(cerca: string, status: number): Promise<string> {
  stato.cerca = cerca;
  stato.sostituiti = [];
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: status < 400, status, json: async () => ({}) })));
  const contenitore = document.createElement('div');
  document.body.appendChild(contenitore);
  const radice: Root = createRoot(contenitore);
  try {
    await act(async () => { radice.render(createElement(AccettaCondizioniPage)); });
    const spunta = contenitore.querySelector('input[type="checkbox"]') as HTMLInputElement;
    await act(async () => { spunta.click(); });
    const continua = [...contenitore.querySelectorAll('button')].find((b) => b.textContent?.includes('Continua')) as HTMLButtonElement;
    await act(async () => { continua.click(); });
  } finally {
    act(() => radice.unmount());
    contenitore.remove();
    vi.unstubAllGlobals();
  }
  expect(stato.sostituiti).toHaveLength(1);
  return stato.sostituiti[0];
}

/** Il giro intero a partire da `next`: sessione scaduta, accesso, Termini accettati. */
async function giro(next: string) {
  const versoLAccesso = new URL(await accetta(new URLSearchParams({ next }).toString(), 401), SITO);
  expect(versoLAccesso.pathname).toBe('/sign-in');
  // Come app/sign-in/page.tsx: il ritorno passa da safeInternalPath.
  const returnTo = safeInternalPath(versoLAccesso.searchParams.get('returnTo'), '/');
  if (!returnTo.startsWith('/accetta-condizioni')) return { returnTo, arrivo: returnTo };
  const arrivo = await accetta(new URL(returnTo, SITO).search.slice(1), 200);
  return { returnTo, arrivo };
}

function cassaLunga(lunghezza: number, pezzo = 'x'): string {
  let s = '/checkout?passo=2&nota=';
  while (s.length + pezzo.length <= lunghezza) s += pezzo;
  return s.padEnd(lunghezza, 'x');
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  stato.cerca = '';
});

describe('sessione scaduta sui Termini: con una cassa lunga si torna alla cassa, non alla home', () => {
  // Codificati dentro `returnTo`, «/», «?», «&» e «=» prendono tre caratteri l'uno.
  for (const [lunghezza, pezzo] of [[450, '&n=1'], [480, 'x'], [510, 'x']] as const) {
    it(`cassa di ${lunghezza} caratteri: dopo accesso e «accetto» si torna a /checkout`, async () => {
      const next = cassaLunga(lunghezza, pezzo);
      expect(next.length).toBe(lunghezza);
      expect(`/accetta-condizioni?next=${encodeURIComponent(next)}`.length).toBeGreaterThan(512);
      expect(safeInternalPath(next, '/'), 'la cassa da sola passa ancora il controllo').toBe(next);
      const { arrivo } = await giro(next);
      expect(new URL(arrivo, SITO).pathname, 'finiva sulla home').toBe('/checkout');
    });
  }

  it('cassa con molti «%xx» (ogni % diventa %25): si torna a /checkout', async () => {
    const next = cassaLunga(320, '%C3%A8%20');
    expect(encodeURIComponent(next).length).toBeGreaterThan(512);
    const { arrivo } = await giro(next);
    expect(new URL(arrivo, SITO).pathname, 'finiva sulla home').toBe('/checkout');
  });

  it('una cassa che ci sta torna intera, coi suoi parametri', async () => {
    const next = '/checkout?passo=2&registrazione=email&nota=caff%C3%A8';
    const { arrivo } = await giro(next);
    expect(arrivo).toBe(next);
  });
});

describe('il ritorno resta sempre sul sito', () => {
  const STRANI = ['//sito-truffa.example/checkout', '/\\sito-truffa.example/checkout', '/%5Csito-truffa.example/checkout'];
  for (const inizio of STRANI) {
    for (const coda of ['', `?nota=${'%C3%A8'.repeat(80)}`, `?nota=${'x'.repeat(470)}`]) {
      it(`${inizio}${coda ? ' con una coda lunga' : ''}: resta sul sito`, async () => {
        const { returnTo, arrivo } = await giro(inizio + coda);
        for (const dove of [returnTo, arrivo]) {
          expect(new URL(dove, SITO).origin).toBe(SITO);
          expect(dove.startsWith('//')).toBe(false);
          expect(dove.split(/[?#]/, 1)[0].includes('\\')).toBe(false);
        }
      });
    }
  }
});
