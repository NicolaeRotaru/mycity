/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, createElement, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { readFileSync } from 'node:fs';

/**
 * S06 — Le foto del prodotto nel modulo del negozio.
 *
 * 245: «Sfondo bianco» chiama un servizio a pagamento: segue l'interruttore degli
 *      strumenti AI dei negozi, nella rotta e nel campo foto.
 * 304: due caricamenti uno dopo l'altro non si cancellano le foto, e il modulo
 *      resta «in caricamento» finché non sono finiti tutti e due.
 * 238: i comandi sotto le foto sono grandi almeno 44 punti.
 */

const getBgRemovalProvider = vi.fn(() => ({ removeBackground: vi.fn() }));
vi.mock('@/lib/bg-removal', () => ({ getBgRemovalProvider }));
vi.mock('@/lib/rate-limit', () => ({ rateLimitAsync: async () => ({ allowed: true }) }));
vi.mock('@/lib/api/middleware', () => ({
  withSellerAuth:
    (h: (ctx: { user: { id: string }; req: Request }) => unknown) => (req: Request) =>
      h({ user: { id: 'u1' }, req }),
}));

type Rilascio = (urls: string[]) => void;
const rilasci: Rilascio[] = [];
vi.mock('@/lib/products/uploadImages', () => ({
  fotoTroppoPiccole: async () => [],
  uploadProductImages: () => new Promise<string[]>((res) => { rilasci.push(res); }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock('@/components/seller/CameraCapture', () => ({
  default: ({ onCapture }: { onCapture: (f: File) => void }) =>
    createElement('button', {
      type: 'button',
      'data-scatta': '1',
      onClick: () => onCapture(new File(['x'], 'x.jpg', { type: 'image/jpeg' })),
    }, 'scatta'),
}));
vi.mock('@/components/seller/BackgroundRemovalPreview', () => ({ default: () => null }));
// 5/12/2026 — Gli strumenti AI dei negozi sono riaccesi (lib/funzioni-al-lancio.ts): questa prova
// misura la versione SPENTA, quindi l'interruttore lo spegne per finta.
vi.mock('@/lib/funzioni-al-lancio', async (originale) => ({ ...((await originale()) as Record<string, unknown>), AI_NEGOZI_ACCESA: false }));
vi.mock('@/components/ui/LoadingState', () => ({ LoadingState: () => null }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('245 — «Sfondo bianco» spento finché gli strumenti AI dei negozi sono spenti', () => {
  it('la rotta risponde 503 prima di cercare il fornitore', async () => {
    const { POST } = await import('@/app/api/image/remove-bg/route');
    const req = new Request('http://x/api/image/remove-bg', {
      method: 'POST',
      body: JSON.stringify({ image_base64: 'AAAA', media_type: 'image/png' }),
    });
    const res = await (POST as unknown as (r: Request) => Promise<Response>)(req);
    expect(res.status).toBe(503);
    expect(getBgRemovalProvider).not.toHaveBeenCalled();
  });

  it('il campo foto non mostra il pulsante per impostazione, e lo mostra solo se acceso', async () => {
    const { default: ProductImagesField } = await import('@/components/seller/ProductImagesField');
    const div = document.createElement('div');
    const root = createRoot(div);
    await act(async () => {
      root.render(createElement(ProductImagesField, { value: ['https://x/a.jpg'], onChange: () => {} }));
    });
    expect(div.textContent).not.toContain('Sfondo bianco');
    await act(async () => {
      root.render(createElement(ProductImagesField, {
        value: ['https://x/a.jpg'], onChange: () => {}, sfondoBiancoAcceso: true,
      }));
    });
    expect(div.textContent).toContain('Sfondo bianco');
    root.unmount();
  });

  it('il modulo prodotto passa l\'interruttore al campo foto', () => {
    const src = readFileSync('components/seller/ProductForm.tsx', 'utf8');
    // 5/12/2026 — Più il suo interruttore (SFONDO_BIANCO_ACCESO): l'IA si è riaccesa, il
    // fornitore dello sfondo no (lo-sfondo-bianco-resta-spento-con-l-ia-accesa.test.tsx).
    expect(src).toMatch(/sfondoBiancoAcceso=\{aiAccesa && SFONDO_BIANCO_ACCESO\}/);
  });
});

describe('304 — due caricamenti di fila', () => {
  beforeEach(() => { rilasci.length = 0; });

  it('le foto del primo restano quando finisce il secondo, e il caricamento finisce solo alla fine', async () => {
    const { default: ProductImagesField } = await import('@/components/seller/ProductImagesField');
    const stati: boolean[] = [];
    let ultime: string[] = [];
    function Contenitore() {
      const [v, setV] = useState<string[]>([]);
      ultime = v;
      return createElement(ProductImagesField, {
        value: v, onChange: setV, onUploadingChange: (b: boolean) => stati.push(b),
      });
    }
    const div = document.createElement('div');
    const root = createRoot(div);
    await act(async () => { root.render(createElement(Contenitore)); });
    const scatta = div.querySelector('[data-scatta]') as HTMLButtonElement;
    await act(async () => { scatta.click(); });
    await act(async () => { scatta.click(); });
    // Prima di salire ogni foto prende la sua impronta (le foto doppie, 10/12): il caricamento parte un attimo dopo.
    await act(async () => { await vi.waitFor(() => expect(rilasci).toHaveLength(2)); });
    await act(async () => { rilasci[0](['https://x/1.jpg']); });
    expect(stati[stati.length - 1]).toBe(true);
    await act(async () => { rilasci[1](['https://x/2.jpg']); });
    expect(ultime).toEqual(['https://x/1.jpg', 'https://x/2.jpg']);
    expect(stati[stati.length - 1]).toBe(false);
    root.unmount();
  });
});

describe('238 — comandi delle foto a misura di dito', () => {
  it('frecce, copertina e × sono almeno 40-44 punti', () => {
    const src = readFileSync('components/seller/ProductImagesField.tsx', 'utf8');
    expect(src.match(/h-11 w-11/g)?.length ?? 0).toBeGreaterThanOrEqual(3);
    expect(src).toContain('w-10 h-10');
    expect(src).not.toContain('w-6 h-6');
    expect(src).not.toMatch(/rounded p-1 text-ink-500/);
  });
});

describe('10/12 — la stessa foto non sale due volte (i cinque controlli della scheda)', () => {
  beforeEach(() => { rilasci.length = 0; });

  it('una copia di una foto già sulla scheda non si carica, con l\'avviso; tolta, si può ricaricare', async () => {
    const { toast } = await import('sonner');
    const { default: ProductImagesField } = await import('@/components/seller/ProductImagesField');
    let ultime: string[] = [];
    let imposta: (v: string[]) => void = () => {};
    function Contenitore() {
      const [v, setV] = useState<string[]>([]);
      ultime = v;
      imposta = setV;
      return createElement(ProductImagesField, { value: v, onChange: setV });
    }
    const div = document.createElement('div');
    const root = createRoot(div);
    await act(async () => { root.render(createElement(Contenitore)); });
    const scatta = div.querySelector('[data-scatta]') as HTMLButtonElement;

    await act(async () => { scatta.click(); });
    await act(async () => { await vi.waitFor(() => expect(rilasci).toHaveLength(1)); });
    await act(async () => { rilasci[0](['https://x/1.jpg']); });
    expect(ultime).toEqual(['https://x/1.jpg']);

    // Lo stesso scatto (stessi byte) una seconda volta: non sale, e il negozio sa perché.
    vi.mocked(toast.warning).mockClear();
    await act(async () => { scatta.click(); });
    await act(async () => {
      await vi.waitFor(() => expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining("c'è già fra le foto")));
    });
    expect(rilasci).toHaveLength(1);
    expect(ultime).toEqual(['https://x/1.jpg']);

    // Tolta dalla scheda, la stessa foto si può ricaricare.
    await act(async () => { imposta([]); });
    await act(async () => { scatta.click(); });
    await act(async () => { await vi.waitFor(() => expect(rilasci).toHaveLength(2)); });
    root.unmount();
  });

  it('due foto caricate insieme: ognuna tiene la sua impronta, e la seconda ricaricata da sola si riconosce', async () => {
    const { toast } = await import('sonner');
    const { default: ProductImagesField } = await import('@/components/seller/ProductImagesField');
    let ultime: string[] = [];
    function Contenitore() {
      const [v, setV] = useState<string[]>([]);
      ultime = v;
      return createElement(ProductImagesField, { value: v, onChange: setV });
    }
    const div = document.createElement('div');
    const root = createRoot(div);
    await act(async () => { root.render(createElement(Contenitore)); });
    const input = div.querySelector('input[aria-label="Carica le foto del prodotto"]') as HTMLInputElement;
    const scegli = async (files: File[]) => {
      Object.defineProperty(input, 'files', { value: files, configurable: true });
      await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    };

    await scegli([new File(['prima'], 'a.jpg', { type: 'image/jpeg' }), new File(['seconda'], 'b.jpg', { type: 'image/jpeg' })]);
    await act(async () => { await vi.waitFor(() => expect(rilasci).toHaveLength(1)); });
    await act(async () => { rilasci[0](['https://x/a.jpg', 'https://x/b.jpg']); });
    expect(ultime).toEqual(['https://x/a.jpg', 'https://x/b.jpg']);

    vi.mocked(toast.warning).mockClear();
    await scegli([new File(['seconda'], 'b-di-nuovo.jpg', { type: 'image/jpeg' })]);
    await act(async () => {
      await vi.waitFor(() => expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining("c'è già fra le foto")));
    });
    expect(rilasci).toHaveLength(1);
    root.unmount();
  });
});
