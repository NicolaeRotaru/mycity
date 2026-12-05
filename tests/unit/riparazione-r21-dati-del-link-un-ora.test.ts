/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { monta } from './aiuti/monta-componente';
import { accendi, clicca } from './aiuti/schermo';

/**
 * R21-001 — Il link «Ho già un account» salva nome, indirizzo e telefono dell'ospite nella memoria della
 * scheda, perché tornino nel modulo dopo l'accesso. Senza un limite di tempo restavano lì finché la
 * scheda restava aperta: chi rinunciava all'accesso su un computer condiviso li lasciava al prossimo
 * che apriva la cassa in quella scheda. Ora valgono un'ora dal salvataggio: entro l'ora tornano (e si
 * tolgono), dopo non tornano e si tolgono lo stesso. «Ordina» da ospite (memoria del browser) resta com'era.
 *
 * Si monta la cassa vera, come in onda3-r05-012: un ospite scrive, tocca il link, e la cassa si riapre
 * più tardi con l'orologio finto.
 */
vi.mock('sonner', () => ({
  toast: Object.assign(() => undefined, { success: () => undefined, info: () => undefined, error: () => undefined, warning: () => undefined }),
}));

const g = globalThis as Record<string, unknown>;
const PANE = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
const FILONE = { id: 'p-filone', name: 'Filone', price: 15, quantity: 1, sellerId: PANE, storeName: 'Pane Quotidiano' };
const GRUPPI = { groups: [{ sellerId: PANE, storeName: 'Pane Quotidiano', storeLat: 45.0526, storeLng: 9.693, items: [FILONE] }], orphans: [], stockIssues: [], variantIssues: [], prezziCambiati: [] };
const SALVATAGGIO = new Date('2026-06-10T08:00:00Z');
const MINUTO = 60_000;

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
  vi.useRealTimers();
});

async function assesta(n = 12) {
  for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

function datiDellOspite(o: { queryKey: readonly unknown[] }): unknown {
  const [chi] = o.queryKey;
  if (chi === 'checkout-groups') return GRUPPI;
  if (chi === 'auth-user') return null;
  if (chi === 'user-addresses') return [];
  return undefined;
}

/** La cassa aperta da un ospite, nell'istante dell'orologio finto. */
async function apriLaCassa() {
  schermo?.smonta();
  localStorage.setItem('cart', JSON.stringify([FILONE]));
  g.__UTENTE__ = null;
  g.__DATI_QUERY__ = datiDellOspite;
  const pagina = (await monta('app/checkout/page.tsx')).default;
  schermo = accendi(pagina, {});
  await assesta();
  window.addEventListener('click', fermaNavigazione);
  return schermo.radice;
}

async function scrivi(r: HTMLElement, nome: string, valore: string) {
  const campo = r.querySelector<HTMLInputElement>(`#checkout-form input[name="${nome}"]`);
  expect(campo, `il campo ${nome} non c’è`).not.toBeNull();
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(campo!), 'value')?.set;
  await act(async () => {
    setter?.call(campo, valore);
    campo!.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const valore = (r: HTMLElement, nome: string) => r.querySelector<HTMLInputElement>(`#checkout-form input[name="${nome}"]`)?.value ?? null;

/** L'ospite scrive nome e telefono e tocca «Ho già un account» all'ora del salvataggio. */
async function ospiteToccaIlLink() {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(SALVATAGGIO);
  const r = await apriLaCassa();
  await scrivi(r, 'fullName', 'Anna Ospite');
  await scrivi(r, 'phone', '3331234567');
  const link = [...r.querySelectorAll<HTMLAnchorElement>('a')].find((a) => /Ho già un account/.test(a.textContent ?? ''));
  expect(link, 'il link «Ho già un account» non c’è').toBeDefined();
  clicca(link!);
  await assesta(2);
  expect(sessionStorage.getItem('mc_checkout_draft'), 'controprova: il link deve salvare i dati per il ritorno').not.toBeNull();
}

describe('R21-001 · i dati salvati dal link «Ho già un account» valgono un’ora', () => {
  it('entro l’ora (50 minuti dopo) tornano nel modulo, e la chiave si toglie appena ripresi', async () => {
    await ospiteToccaIlLink();
    vi.setSystemTime(new Date(SALVATAGGIO.getTime() + 50 * MINUTO));
    const r = await apriLaCassa();
    expect(valore(r, 'fullName')).toBe('Anna Ospite');
    expect(valore(r, 'phone')).toBe('3331234567');
    expect(sessionStorage.getItem('mc_checkout_draft')).toBeNull();
  }, 60000);

  it('IL CASO DELLA VOCE — dopo l’ora (61 minuti) non tornano, e la chiave sparisce lo stesso', async () => {
    await ospiteToccaIlLink();
    vi.setSystemTime(new Date(SALVATAGGIO.getTime() + 61 * MINUTO));
    const r = await apriLaCassa();
    expect(valore(r, 'fullName'), 'nome dell’ospite tornato dopo l’ora: i dati non hanno un limite di tempo').toBe('');
    expect(valore(r, 'phone')).toBe('');
    expect(sessionStorage.getItem('mc_checkout_draft')).toBeNull();
    expect(localStorage.getItem('mc_checkout_draft')).toBeNull();
  }, 60000);

  it('una giornata dopo, nella stessa scheda, nessun dato dell’ospite', async () => {
    await ospiteToccaIlLink();
    vi.setSystemTime(new Date(SALVATAGGIO.getTime() + 24 * 60 * MINUTO));
    const r = await apriLaCassa();
    expect(valore(r, 'fullName')).toBe('');
    expect(sessionStorage.getItem('mc_checkout_draft')).toBeNull();
  }, 60000);

  it('controprova: la bozza di «Ordina» (memoria del browser) torna anche dopo l’ora, come prima', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(SALVATAGGIO.getTime() + 3 * 60 * MINUTO));
    localStorage.setItem('mc_checkout_draft', JSON.stringify({ form: { fullName: 'Bruno Ordina', phone: '3330000000' }, metodoPagamento: 'cod', sceltaIl: SALVATAGGIO.getTime() }));
    const r = await apriLaCassa();
    expect(valore(r, 'fullName')).toBe('Bruno Ordina');
    expect(localStorage.getItem('mc_checkout_draft')).toBeNull();
  }, 60000);
});
