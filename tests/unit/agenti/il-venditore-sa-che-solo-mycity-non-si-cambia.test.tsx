/**
 * @vitest-environment jsdom
 */
/**
 * 3/12/2026 — Nicola: «il cliente non può cambiare ciò che aveva selezionato il venditore». Il collaudo ha trovato che il
 * modulo del venditore diceva il contrario: «Nessuno — se vuole, lo sceglie dal link», e dopo il Sì «Se vuole anche i
 * servizi, dallo stesso link può scegliere un abbonamento». Il link invece mostra il «Solo MyCity» fermo. Casi
 * (dato → atteso):
 *  · il venditore apre «Aggiungi attività» → la voce senza abbonamento dice che dal link il titolare non lo aggiunge, e la
 *    frase in alto dice che non si cambia anche senza abbonamento (3/12: la parola «Nessuno» è stata tolta);
 *  · sceglie MyCity sì e «Nessuno», preme «Sì, aggiungi» → il messaggio col link dice che il titolare non lo può cambiare,
 *    e non promette un abbonamento dal link.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const { default: AggiungiAttivita } = await import('@/components/agenti/AggiungiAttivita');

let root: Root | null = null;
afterEach(() => { act(() => root?.unmount()); root = null; document.body.innerHTML = ''; vi.unstubAllGlobals(); vi.useRealTimers(); });

async function monta() {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  const radice = document.createElement('div');
  document.body.appendChild(radice);
  root = createRoot(radice);
  await act(async () => { root!.render(createElement(AggiungiAttivita, { lavoro: '11111111-2222-4333-8444-555555555555', nome: 'Fiori di Ada', consigliato: 'business' })); });
  return radice;
}
const bottone = (r: HTMLElement, testo: string) => [...r.querySelectorAll('button')].find((b) => b.textContent === testo) as HTMLButtonElement;

describe('il venditore sa che il «Solo MyCity» non si cambia dal link', () => {
  it('la voce «Nessuno» e la frase in alto non promettono più la scelta al titolare', async () => {
    const r = await monta();
    await act(async () => { bottone(r, 'Aggiungi attività').click(); });
    const nessuno = (r.querySelector('input[type="radio"][value="nessuno"]') as HTMLInputElement).closest('label')!;
    expect(nessuno.textContent).toContain('dal link il titolare non lo aggiunge');
    expect(nessuno.textContent).not.toContain('lo sceglie dal link');
    expect(r.textContent).toContain('non lo può cambiare, anche se non scegli un abbonamento');
    // 3/12/2026 — Nicola: via la parola «Nessuno» dalla voce (sul telefono andava a capo lettera per lettera).
    expect(nessuno.textContent).not.toContain('Nessuno');
    expect(r.textContent).not.toContain('«Nessuno»');
    expect(r.textContent).not.toContain('quello che lasci vuoto lo sceglie lui');
  });

  it('dopo il Sì con «Solo MyCity» il messaggio col link non promette un abbonamento dal link', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true, data: { nome: 'Fiori di Ada', nuova: true, link: 'https://www.mycity-marketplace.com/preventivo/abc', avvisato: true, avvisoDovuto: true, fascia: 'gratis', mycity: true, sbloccata: false, giaOnline: false, segnato: true } }), { status: 201 })));
    const r = await monta();
    await act(async () => { bottone(r, 'Aggiungi attività').click(); });
    await act(async () => { (r.querySelector('input[type="radio"][value="si"]') as HTMLInputElement).click(); });
    await act(async () => { (r.querySelector('input[type="radio"][value="nessuno"]') as HTMLInputElement).click(); });
    await act(async () => { bottone(r, 'Sì, aggiungi').click(); });
    expect(r.textContent).toContain('trova «Solo MyCity» già segnato, e non lo può cambiare');
    expect(r.textContent).not.toContain('dallo stesso link può scegliere un abbonamento');
  });
});
