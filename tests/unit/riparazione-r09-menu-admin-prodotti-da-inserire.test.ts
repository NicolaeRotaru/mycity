/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, afterEach } from 'vitest';
import { monta } from './aiuti/monta-componente';
import { accendi, attendi } from './aiuti/schermo';

/**
 * Il modulo «Nuovo prodotto» aperto da «Prodotti da inserire» (?negozio=…) deve lasciare accesa nel
 * menu laterale la voce da cui si è arrivati, non «Prodotti».
 */
const globali = globalThis as Record<string, unknown>;

afterEach(() => {
  document.body.innerHTML = '';
  window.history.pushState({}, '', '/');
  for (const k of ['__DATI_QUERY__', '__PROFILO__', '__UTENTE__', '__PERCORSO_FINTO__']) globali[k] = undefined;
});

async function accese(percorso: string, query: string): Promise<string[]> {
  globali.__UTENTE__ = { id: 'admin-1', email: 'nicola@test.it' };
  globali.__PROFILO__ = { isAuthenticated: true, isAdmin: true, profile: { id: 'admin-1', full_name: 'Nicola', role: 'admin' } };
  globali.__PERCORSO_FINTO__ = percorso;
  globali.__DATI_QUERY__ = () => undefined;
  window.history.pushState({}, '', percorso + query);
  const mod = await monta('components/admin/AdminSidebar.tsx');
  const s = accendi(mod.default as never, {});
  await attendi();
  const voci = [...document.querySelectorAll('a[aria-current="page"]')].map((a) => a.textContent?.trim() ?? '');
  s.smonta();
  return voci;
}

describe('menu laterale admin sul modulo «Nuovo prodotto»', () => {
  it('arrivando da «Prodotti da inserire» accende quella voce e non «Prodotti»', async () => {
    const voci = await accese('/admin/products/new', '?negozio=11111111-2222-3333-4444-555555555555');
    expect(voci).toEqual(['Prodotti da inserire']);
  }, 60000);

  it('aperto da «Prodotti» (senza negozio) resta accesa «Prodotti»', async () => {
    const voci = await accese('/admin/products/new', '');
    expect(voci).toEqual(['Prodotti']);
  }, 60000);

  it('con ?negozio= vuoto o storto la pagina lo ignora, e resta accesa «Prodotti»', async () => {
    expect(await accese('/admin/products/new', '?negozio=')).toEqual(['Prodotti']);
    expect(await accese('/admin/products/new', '?negozio=pippo')).toEqual(['Prodotti']);
  }, 60000);
});
