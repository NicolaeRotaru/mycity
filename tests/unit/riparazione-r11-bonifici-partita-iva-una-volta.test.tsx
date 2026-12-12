/**
 * @vitest-environment jsdom
 */
/**
 * R11-005 — In «Dati del negozio» la partita IVA si scrive una volta sola (nel suo riquadro). Il modulo dei
 * bonifici la mostra in sola lettura, anche quella appena salvata, e non la chiede di nuovo.
 * Cosa si salva non cambia: stessa rotta (PATCH /api/seller/apply), gli stessi otto campi.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

vi.mock('sonner', () => ({ toast: { success: () => undefined, error: () => undefined } }));
import DatiPerIBonifici, { type DatiBonifici } from '@/components/seller/DatiPerIBonifici';

const base: DatiBonifici = {
  billingIban: 'IT60X0542811101000000123456', businessLegalName: 'Pane snc', businessVatNumber: '',
  businessAddress: 'Via Calzolai 1', businessCity: 'Piacenza', businessZip: '29121', businessPec: '', businessSdi: '',
};
const accesi: Root[] = [];
const radice = document.createElement('div');
document.body.appendChild(radice);
const root = createRoot(radice);
accesi.push(root);
const monta = async (iniziali: DatiBonifici) => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  await act(async () => { root.render(createElement(DatiPerIBonifici, { iniziali })); });
};
const iva = () => radice.querySelector('input[name="businessVatNumber"]') as HTMLInputElement;
const salva = () => Array.from(radice.querySelectorAll('button')).find((b) => b.textContent?.includes('Salva')) as HTMLButtonElement;
afterEach(() => { vi.unstubAllGlobals(); });

describe('R11-005 modulo bonifici e partita IVA', () => {
  it('manca: il campo non si scrive qui, rimanda al riquadro e non si può salvare', async () => {
    await monta(base);
    expect(iva().readOnly).toBe(true);
    expect(iva().value).toBe('');
    expect(radice.textContent).toContain('Scrivila prima nel riquadro «Partita IVA»');
    expect(salva().disabled).toBe(true);
  });

  it('appena salvata dal riquadro: il modulo la mostra in sola lettura senza ricaricarsi', async () => {
    await monta(base);
    await monta({ ...base, businessVatNumber: '01234567897' });
    expect(iva().value).toBe('01234567897');
    expect(iva().readOnly).toBe(true);
    expect(salva().disabled).toBe(false);
  });

  it('salva con la stessa rotta e gli stessi otto campi, la partita IVA è quella della pagina', async () => {
    const chiamate: Array<{ url: string; metodo: string; corpo: Record<string, unknown> }> = [];
    vi.stubGlobal('fetch', async (url: string, o: { method: string; body: string }) => {
      chiamate.push({ url, metodo: o.method, corpo: JSON.parse(o.body) });
      return new Response('{}', { status: 200 });
    });
    await monta({ ...base, businessVatNumber: '01234567897' });
    await act(async () => { salva().click(); });
    expect(chiamate).toHaveLength(1);
    expect(chiamate[0].url).toBe('/api/seller/apply');
    expect(chiamate[0].metodo).toBe('PATCH');
    expect(Object.keys(chiamate[0].corpo).sort()).toEqual(Object.keys(base).sort());
    expect(chiamate[0].corpo.businessVatNumber).toBe('01234567897');
  });

  it('partita IVA presente: il testo non contraddice la pagina profilo («Modifica la richiesta»)', async () => {
    await monta({ ...base, businessVatNumber: '01234567897' });
    expect(radice.textContent).toContain('«Modifica la richiesta»');
    expect(radice.textContent).toContain('scrivi all’assistenza');
    expect(radice.textContent).not.toContain('per cambiarla scrivi all’assistenza');
  });
});
