/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * Dopo «No, solo i servizi» il titolo non accorda al femminile un nome qualunque
 * («Bar Sport Duomo è aggiunta»): ora la parola che si accorda è «attività».
 */
const { default: AggiungiAttivita } = await import('@/components/agenti/AggiungiAttivita');

let root: Root | null = null;
afterEach(() => { act(() => root?.unmount()); root = null; document.body.innerHTML = ''; vi.unstubAllGlobals(); });

async function titoloDopoSoloServizi(nome: string, nuova: boolean) {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true, data: { nuova, link: null, avvisato: true, fascia: 'base', sbloccata: true, giaOnline: false } }), { status: 201 })));
  const radice = document.createElement('div');
  document.body.appendChild(radice);
  root = createRoot(radice);
  await act(async () => { root!.render(createElement(AggiungiAttivita, { lavoro: '11111111-2222-4333-8444-555555555555', nome, consigliato: 'base' })); });
  const bottone = (t: string) => [...radice.querySelectorAll('button')].find((b) => b.textContent === t) as HTMLButtonElement;
  await act(async () => { bottone('Aggiungi attività').click(); });
  await act(async () => { (radice.querySelector('input[type="radio"][value="no"]') as HTMLInputElement).click(); });
  await act(async () => { (radice.querySelector('input[type="radio"][value="base"]') as HTMLInputElement).click(); });
  await act(async () => { (radice.querySelector('input[type="checkbox"][value="social"]') as HTMLInputElement).click(); });
  await act(async () => { bottone('Sì, aggiungi').click(); });
  return radice.querySelector('h2')?.textContent ?? '';
}

describe('titolo dopo «No, solo i servizi»', () => {
  it('non dice «è aggiunta» riferito al nome', async () => {
    const t = await titoloDopoSoloServizi('Bar Sport Duomo', true);
    expect(t).not.toMatch(/è aggiunta/);
    expect(t).toBe('Bar Sport Duomo: attività aggiunta, solo coi servizi');
  });

  it('se c’era già, lo stesso: la parola che si accorda è «attività»', async () => {
    const t = await titoloDopoSoloServizi('Il Forno', false);
    expect(t).toBe('Il Forno: attività già aggiunta, solo i servizi');
  });
});
