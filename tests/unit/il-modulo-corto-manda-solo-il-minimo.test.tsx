/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { fireEvent } from '@testing-library/dom';

/**
 * 25/11/2026 — Il collaudo del modulo corto: la prova del server usava un corpo scritto a mano.
 * Qui si compila il modulo VERO e si guarda cosa manda. Se un giorno il modulo torna a mandare
 * logo, foto o IBAN vuoti, chi corregge la richiesta li vedrebbe cancellati (il server scrive le
 * colonne dei campi che arrivano): questa prova diventa rossa prima.
 */

vi.mock('@/components/StoreLocationPickerLazy', async () => {
  const { useEffect } = await import('react');
  return {
    default: function Finto({ onChange }: { onChange: (l: unknown) => void }) {
      useEffect(() => { onChange({ address: 'Via Roma 1, 29121 Piacenza', lat: 45.05, lng: 9.69, confermata: true }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
      return null;
    },
  };
});
vi.mock('next/link', async () => {
  const { createElement: ce } = await import('react');
  return { default: ({ href, children, ...r }: Record<string, unknown>) => ce('a', { href: String(href), ...r }, children as never) };
});

import SellerApplicationForm from '@/components/SellerApplicationForm';

const accesi: Root[] = [];
afterEach(() => {
  for (const r of accesi.splice(0)) act(() => r.unmount());
  document.body.innerHTML = '';
});

const scrivi = (radice: HTMLElement, nome: string, valore: string) => {
  const campo = radice.querySelector(`input[name="${nome}"]`) as HTMLInputElement;
  fireEvent.input(campo, { target: { value: valore } });
};

describe('il modulo corto manda solo il minimo', () => {
  it('compilato e inviato, manda solo i dati per riconoscere l attività e le spunte', async () => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    const inviati: Record<string, unknown>[] = [];
    const radice = document.createElement('div');
    document.body.appendChild(radice);
    const root = createRoot(radice);
    accesi.push(root);
    await act(async () => {
      root.render(createElement(SellerApplicationForm, { onSubmit: (d: Record<string, unknown>) => { inviati.push(d); } } as never));
    });
    await act(async () => {
      scrivi(radice, 'storeName', 'Bar Roma');
      scrivi(radice, 'businessVatNumber', '01234567897');
      scrivi(radice, 'contactPhone', '3331234567');
      for (const spunta of ['acceptTos', 'acceptPrivacy', 'acceptAccuracy']) {
        fireEvent.click(radice.querySelector(`input[name="${spunta}"]`) as HTMLInputElement);
      }
    });
    await act(async () => {
      fireEvent.submit(radice.querySelector('form') as HTMLFormElement);
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(inviati, 'il modulo compilato non è partito').toHaveLength(1);
    // 07/12/2026 — Il tipo è facoltativo e non parte più da «negozio»: chi non lo sceglie non lo manda.
    expect(Object.keys(inviati[0]).sort()).toEqual([
      'acceptBilling', 'acceptPrivacy', 'acceptAccuracy', 'acceptTos',
      'businessVatNumber', 'contactPhone',
      'storeAddress', 'storeLat', 'storeLng', 'storeName',
    ].sort());
    expect(inviati[0]).toMatchObject({ storeName: 'Bar Roma', storeAddress: 'Via Roma 1, 29121 Piacenza' });
  });

  /**
   * 11/12/2026 — Nicola: «il nome del negozio è obbligatorio». Il modulo vero, con le spunte e senza nome, non parte
   * e dice cosa manca; col solo nome e le spunte parte, senza partita IVA, telefono e tipo. Rossa sul modulo di prima,
   * che col nome vuoto partiva.
   */
  it('senza nome non parte; col solo nome e le spunte parte', async () => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    const inviati: Record<string, unknown>[] = [];
    const radice = document.createElement('div');
    document.body.appendChild(radice);
    const root = createRoot(radice);
    accesi.push(root);
    await act(async () => {
      root.render(createElement(SellerApplicationForm, { onSubmit: (d: Record<string, unknown>) => { inviati.push(d); } } as never));
    });
    // Il nome sta fuori dal riquadro chiuso dei facoltativi: si vede subito.
    const campoNome = radice.querySelector('input[name="storeName"]') as HTMLInputElement;
    expect(campoNome.closest('details'), 'il nome non deve stare nel riquadro dei facoltativi').toBeNull();
    await act(async () => {
      for (const spunta of ['acceptTos', 'acceptPrivacy', 'acceptAccuracy']) {
        fireEvent.click(radice.querySelector(`input[name="${spunta}"]`) as HTMLInputElement);
      }
    });
    await act(async () => {
      fireEvent.submit(radice.querySelector('form') as HTMLFormElement);
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(inviati, 'senza nome il modulo è partito').toHaveLength(0);
    expect(radice.textContent).toContain('Scrivi il nome del tuo negozio');
    // Manca solo il nome: il riquadro dei facoltativi resta chiuso.
    expect((radice.querySelector('details') as HTMLDetailsElement).open, 'senza nome si apre il riquadro dei facoltativi').toBe(false);

    await act(async () => { scrivi(radice, 'storeName', '  Forno Rossi '); });
    await act(async () => {
      fireEvent.submit(radice.querySelector('form') as HTMLFormElement);
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(inviati, 'col nome e le spunte il modulo non è partito').toHaveLength(1);
    expect(inviati[0].storeName).toBe('Forno Rossi');
    for (const facoltativo of ['businessVatNumber', 'contactPhone', 'businessType']) {
      expect(facoltativo in inviati[0], `manderebbe ${facoltativo} vuoto`).toBe(false);
    }
  });
});
