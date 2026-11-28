/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { monta } from './aiuti/monta-componente';
import { accendi, clicca } from './aiuti/schermo';

/**
 * Onda 3 R05-012 — Il link «Ho già un account» lasciava nome, indirizzo e telefono nel browser
 * (localStorage, `mc_checkout_draft`), senza scadenza. Un ospite su un computer condiviso compila la
 * cassa, tocca il link, poi rinuncia all'accesso: una settimana dopo chi apre la cassa trova già
 * scritti i suoi dati. Ora il link scrive la bozza solo nella memoria della scheda (sessionStorage):
 * l'accesso con la password o con Google torna nella stessa scheda e la ritrova, chiusa la scheda
 * non resta niente. «Ordina» da ospite resta com'era (la conferma dell'email apre una scheda nuova).
 *
 * Si monta la cassa vera, come la vede un ospite.
 */
vi.mock('sonner', () => ({
  toast: Object.assign(() => undefined, { success: () => undefined, info: () => undefined, error: () => undefined, warning: () => undefined }),
}));

const g = globalThis as Record<string, unknown>;
const PANE = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
const FILONE = { id: 'p-filone', name: 'Filone', price: 15, quantity: 1, sellerId: PANE, storeName: 'Pane Quotidiano' };
const GRUPPI = { groups: [{ sellerId: PANE, storeName: 'Pane Quotidiano', storeLat: 45.0526, storeLng: 9.693, items: [FILONE] }], orphans: [], stockIssues: [], variantIssues: [], prezziCambiati: [] };

let schermo: ReturnType<typeof accendi> | null = null;
const fermaNavigazione = (e: Event) => e.preventDefault();
afterEach(() => {
  schermo?.smonta();
  schermo = null;
  localStorage.clear();
  sessionStorage.clear();
  window.removeEventListener('click', fermaNavigazione);
  delete g.__DATI_QUERY__;
  delete g.__UTENTE__;
});

async function assesta(n = 12) {
  for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

/** Le letture della cassa per un ospite: i gruppi del carrello, nessun utente, nessun indirizzo. */
function datiDellOspite(o: { queryKey: readonly unknown[] }): unknown {
  const [chi] = o.queryKey;
  if (chi === 'checkout-groups') return GRUPPI;
  if (chi === 'auth-user') return null;
  if (chi === 'user-addresses') return [];
  return undefined;
}

/** Un ospite apre la cassa: nessun accesso, il carrello con un filone. */
async function apriDaOspite() {
  localStorage.setItem('cart', JSON.stringify([FILONE]));
  g.__UTENTE__ = null;
  g.__DATI_QUERY__ = datiDellOspite;
  const pagina = (await monta('app/checkout/page.tsx')).default;
  schermo = accendi(pagina, {});
  await assesta();
  // jsdom non naviga: il clic sul link deve solo far partire l'onClick della pagina.
  window.addEventListener('click', fermaNavigazione);
  return schermo.radice;
}

/** Scrive in un campo del modulo come lo scrive una persona, così React se ne accorge. */
async function scrivi(r: HTMLElement, nome: string, valore: string) {
  const campo = r.querySelector<HTMLInputElement>(`#checkout-form input[name="${nome}"]`);
  expect(campo, `il campo ${nome} non c’è`).not.toBeNull();
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(campo!), 'value')?.set;
  await act(async () => {
    setter?.call(campo, valore);
    campo!.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function linkHoGiaUnAccount(r: HTMLElement): HTMLAnchorElement {
  const link = [...r.querySelectorAll<HTMLAnchorElement>('a')].find((a) => /Ho già un account/.test(a.textContent ?? ''));
  expect(link, 'il link «Ho già un account» non c’è').toBeDefined();
  return link!;
}

describe('Onda 3 R05-012 — «Ho già un account» non lascia i dati dell’ospite nel browser', () => {
  it('la bozza va solo nella memoria della scheda, con i dati scritti, e non in localStorage', async () => {
    const r = await apriDaOspite();
    await scrivi(r, 'fullName', 'Anna Ospite');
    await scrivi(r, 'phone', '3331234567');
    clicca(linkHoGiaUnAccount(r));
    await assesta(2);

    expect(localStorage.getItem('mc_checkout_draft'), 'nome e telefono dell’ospite restano nel browser senza scadenza').toBeNull();
    const nellaScheda = sessionStorage.getItem('mc_checkout_draft');
    expect(nellaScheda, 'la bozza per il ritorno dall’accesso non c’è più').not.toBeNull();
    const bozza = JSON.parse(nellaScheda!) as { form: Record<string, unknown> };
    expect(bozza.form.fullName).toBe('Anna Ospite');
    expect(bozza.form.phone).toBe('3331234567');
  }, 60000);

  it('una bozza più vecchia lasciata nel browser da «Ordina» si toglie: al ritorno vincerebbe sulla nuova', async () => {
    const r = await apriDaOspite();
    // Scritta dopo l'apertura: quella dell'apertura la cassa la riprende e la toglie da sé.
    localStorage.setItem('mc_checkout_draft', JSON.stringify({ form: { fullName: 'Chi c’era prima', phone: '3330000000' }, sceltaIl: Date.now() - 7 * 86_400_000 }));
    await scrivi(r, 'fullName', 'Anna Ospite');
    clicca(linkHoGiaUnAccount(r));
    await assesta(2);

    expect(localStorage.getItem('mc_checkout_draft')).toBeNull();
    expect(JSON.parse(sessionStorage.getItem('mc_checkout_draft') ?? '{}').form?.fullName).toBe('Anna Ospite');
  }, 60000);
});
