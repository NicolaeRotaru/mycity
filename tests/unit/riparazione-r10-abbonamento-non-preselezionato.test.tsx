/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * R10-001 — nel modulo del venditore l'abbonamento partiva già su «solo MyCity»: bastava toccare
 * «Sì, su MyCity» per mandare al titolare un link «solo MyCity» che dal link non può cambiare.
 * Ora nessuna scelta di abbonamento è segnata in partenza: il link parte solo dopo la scelta esplicita.
 */
const { default: AggiungiAttivita } = await import('@/components/agenti/AggiungiAttivita');

let root: Root | null = null;
afterEach(() => { act(() => root?.unmount()); root = null; document.body.innerHTML = ''; vi.unstubAllGlobals(); });

const LAVORO = '11111111-2222-4333-8444-555555555555';

async function monta() {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  const chiamate: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_u: string, o: { body: string }) => {
    chiamate.push(o.body);
    return new Response(JSON.stringify({ ok: true, data: { nuova: true, link: 'https://x.test/p/1', avvisato: true, sbloccata: false, giaOnline: false, segnato: true } }), { status: 201 });
  }));
  const r = document.createElement('div');
  document.body.appendChild(r);
  root = createRoot(r);
  await act(async () => { root!.render(createElement(AggiungiAttivita, { lavoro: LAVORO, nome: 'Bar Prova', consigliato: 'base' })); });
  const bottone = (t: string) => [...r.querySelectorAll('button')].find((b) => b.textContent === t) as HTMLButtonElement;
  await act(async () => { bottone('Aggiungi attività').click(); });
  const radio = (v: string) => r.querySelector(`input[type="radio"][value="${v}"]`) as HTMLInputElement;
  return { r, bottone, radio, chiamate };
}

describe('R10-001 — nessun abbonamento scelto in partenza', () => {
  it('in partenza nessun radio dell’abbonamento è segnato', async () => {
    const { r } = await monta();
    const segnati = [...r.querySelectorAll('input[type="radio"]')].filter((x) => (x as HTMLInputElement).checked);
    expect(segnati).toHaveLength(0);
  });

  it('toccato solo «Sì, su MyCity» il link non parte e un testo dice di scegliere l’abbonamento', async () => {
    const { r, bottone, radio, chiamate } = await monta();
    await act(async () => { radio('si').click(); });
    expect(bottone('Sì, aggiungi').disabled).toBe(true);
    await act(async () => { bottone('Sì, aggiungi').click(); });
    expect(chiamate).toHaveLength(0);
    expect(r.textContent).toMatch(/scegli.*abbonamento/i);
  });

  it('con MyCity su «No» e nessun abbonamento il testo non nomina «solo MyCity»', async () => {
    const { r, bottone, radio } = await monta();
    await act(async () => { radio('no').click(); });
    expect(bottone('Sì, aggiungi').disabled).toBe(true);
    expect(r.textContent).toMatch(/scegli.*abbonamento/i);
    expect(r.textContent).not.toMatch(/solo MyCity\W*» per andare avanti|\(o «solo MyCity»\)/);
  });

  it('con la scelta esplicita «solo MyCity» parte, con fascia nulla', async () => {
    const { bottone, radio, chiamate } = await monta();
    await act(async () => { radio('si').click(); });
    await act(async () => { radio('nessuno').click(); });
    expect(bottone('Sì, aggiungi').disabled).toBe(false);
    await act(async () => { bottone('Sì, aggiungi').click(); });
    expect(chiamate).toHaveLength(1);
    expect(JSON.parse(chiamate[0])).toMatchObject({ mycity: true, fascia: null });
  });
});
