/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * R10-005 — col pagamento online acceso il «Sì» non sblocca la pagina in contanti (si sblocca quando il titolare
 * paga dal link): la risposta porta `pagaOnline: true` e `sbloccata: false`, e la pagina dell'agente non deve
 * leggerla come «lo sblocco è fallito, dillo a Nicola», né dire che si paga in contanti.
 */
const { default: AggiungiAttivita } = await import('@/components/agenti/AggiungiAttivita');

let root: Root | null = null;
afterEach(() => { act(() => root?.unmount()); root = null; document.body.innerHTML = ''; vi.unstubAllGlobals(); });

async function dopoIlSi(data: Record<string, unknown>) {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true, data }), { status: 201 })));
  const r = document.createElement('div');
  document.body.appendChild(r);
  root = createRoot(r);
  await act(async () => { root!.render(createElement(AggiungiAttivita, { lavoro: '11111111-2222-4333-8444-555555555555', nome: 'Bar Prova', consigliato: 'base' })); });
  const bottone = (t: string) => [...r.querySelectorAll('button')].find((b) => b.textContent === t) as HTMLButtonElement;
  await act(async () => { bottone('Aggiungi attività').click(); });
  await act(async () => { (r.querySelector('input[type="radio"][value="si"]') as HTMLInputElement).click(); });
  await act(async () => { (r.querySelector('input[type="radio"][value="base"]') as HTMLInputElement).click(); });
  await act(async () => { bottone('Sì, aggiungi').click(); });
  return r.textContent ?? '';
}

describe('R10-005 — col pagamento online acceso lo sblocco non è un fallimento', () => {
  it('con pagaOnline la pagina non dice «non si è sbloccata» né «contanti»', async () => {
    const t = await dopoIlSi({ nuova: true, link: 'https://x.test/p/1', avvisato: true, fascia: 'base', mycity: true, sbloccata: false, giaOnline: false, pagaOnline: true, segnato: true });
    expect(t).not.toMatch(/non si è sbloccata/);
    expect(t).not.toMatch(/dillo a Nicola/);
    expect(t).not.toMatch(/contanti/);
    expect(t).toMatch(/paga l’abbonamento dal link/);
  });

  it('senza pagaOnline (contanti) uno sblocco mancato resta un errore', async () => {
    const t = await dopoIlSi({ nuova: true, link: 'https://x.test/p/1', avvisato: true, fascia: 'base', mycity: true, sbloccata: false, giaOnline: false, segnato: true });
    expect(t).toMatch(/non si è sbloccata/);
  });
});
