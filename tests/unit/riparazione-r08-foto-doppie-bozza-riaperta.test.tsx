/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';

/**
 * R08-004 — LE FOTO DOPPIE SI FERMAVANO SOLO NELLA STESSA SESSIONE DEL MODULO.
 *
 * L'impronta delle foto stava solo in memoria, per le foto caricate da questo modulo. Chi riapre la
 * bozza piu' tardi ha delle foto gia' sulla scheda (indirizzi pubblici) ma nessuna impronta, e poteva
 * ricaricare la stessa foto. Ora quelle foto si rileggono dal loro indirizzo (niente database) e la
 * copia esatta non sale. Qui il campo e' montato davvero con la bozza riaperta: stessa foto = non sale;
 * una foto diversa sale.
 */

const salite: File[][] = [];
const avvisi: string[] = [];
vi.mock('@/lib/products/uploadImages', () => ({
  fotoTroppoPiccole: async () => [],
  uploadProductImages: async (files: File[]) => { salite.push(files); return files.map((_, i) => `https://cdn.test/nuova-${salite.length}-${i}.jpg`); },
}));
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: (m: string) => { avvisi.push(m); } },
}));
let fotoDaScattare = new File(['stessi-byte'], 'scatto.jpg', { type: 'image/jpeg' });
vi.mock('@/components/seller/CameraCapture', () => ({
  default: ({ onCapture }: { onCapture: (f: File) => void }) =>
    createElement('button', { type: 'button', 'data-scatta': '1', onClick: () => onCapture(fotoDaScattare) }, 'scatta'),
}));
vi.mock('@/components/seller/BackgroundRemovalPreview', () => ({ default: () => null }));
vi.mock('@/components/ui/LoadingState', () => ({ LoadingState: () => null }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const GIA_SULLA_SCHEDA = 'https://cdn.test/gia-sulla-scheda.jpg';

beforeEach(() => {
  salite.length = 0;
  avvisi.length = 0;
  // L'indirizzo pubblico della foto gia' sulla scheda risponde con gli stessi byte della foto che si ricarica.
  vi.stubGlobal('fetch', async (url: string) =>
    String(url) === GIA_SULLA_SCHEDA ? new Response('stessi-byte', { status: 200, headers: { 'content-type': 'image/jpeg' } }) : new Response('', { status: 404 }));
});
afterEach(() => { vi.unstubAllGlobals(); });

async function monta(onChange: (v: string[]) => void) {
  const { default: Campo } = await import('@/components/seller/ProductImagesField');
  const div = document.createElement('div');
  const root = createRoot(div);
  await act(async () => { root.render(createElement(Campo, { value: [GIA_SULLA_SCHEDA], onChange })); });
  const scatta = div.querySelector('[data-scatta]') as HTMLButtonElement;
  return { root, scatta: async () => { await act(async () => { scatta.click(); }); await act(async () => { await new Promise((r) => setTimeout(r, 30)); }); } };
}

describe('R08-004 la bozza riaperta ferma la stessa foto', () => {
  it('la stessa foto gia sulla scheda non sale una seconda volta, e il negoziante lo sa', async () => {
    fotoDaScattare = new File(['stessi-byte'], 'scatto.jpg', { type: 'image/jpeg' });
    const onChange = vi.fn();
    const { root, scatta } = await monta(onChange);
    await scatta();
    expect(salite, 'la stessa foto e salita di nuovo').toHaveLength(0);
    expect(onChange).not.toHaveBeenCalled();
    expect(avvisi.join(' ')).toMatch(/c'è già/);
    root.unmount();
  });

  it('una foto diversa sale come sempre', async () => {
    fotoDaScattare = new File(['altra-foto'], 'altra.jpg', { type: 'image/jpeg' });
    const onChange = vi.fn();
    const { root, scatta } = await monta(onChange);
    await scatta();
    expect(salite).toHaveLength(1);
    expect(onChange).toHaveBeenCalled();
    root.unmount();
  });
});
