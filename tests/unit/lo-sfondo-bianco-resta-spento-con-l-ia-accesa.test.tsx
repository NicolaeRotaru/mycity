/**
 * @vitest-environment jsdom
 *
 * 5/12/2026 — LO SFONDO BIANCO RESTA SPENTO ANCHE CON L'IA DEI NEGOZI ACCESA.
 *
 * Gli strumenti AI per i negozi si sono riaccesi (AI_NEGOZI_ACCESA). «Sfondo
 * bianco» però passa da un altro fornitore a pagamento (remove.bg o Photoroom),
 * che su Vercel non c'è: con il solo interruttore dell'IA il pulsante compariva
 * e rispondeva con un errore a ogni foto. Adesso ha un interruttore suo,
 * SFONDO_BIANCO_ACCESO, letto dalla rotta, dal campo foto e dalla fotocamera.
 *
 * Questa prova usa gli interruttori VERI (nessun finto su funzioni-al-lancio).
 */
import { describe, it, expect, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { AI_NEGOZI_ACCESA, SFONDO_BIANCO_ACCESO } from '@/lib/funzioni-al-lancio';

vi.mock('@/lib/api/middleware', () => ({
  withSellerAuth: (h: (ctx: { user: { id: string }; req: Request }) => unknown) => (req: Request) =>
    h({ user: { id: 'negozio-1' }, req }),
}));
vi.mock('@/components/seller/BackgroundRemovalPreview', () => ({ default: () => null }));
vi.mock('@/components/ui/LoadingState', () => ({ LoadingState: () => null }));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));

import { POST } from '@/app/api/image/remove-bg/route';
import ProductImagesField from '@/components/seller/ProductImagesField';

describe('«Sfondo bianco» con gli interruttori di oggi', () => {
  // 9/12/2026 — L'IA dei negozi è di nuovo spenta: Nicola non paga l'API, e il sito non può
  // usare il suo abbonamento (lib/funzioni-al-lancio.ts). Le prove qui sotto valgono comunque:
  // lo sfondo bianco resta spento con l'IA accesa e con l'IA spenta.
  it('gli interruttori di oggi: IA spenta (niente API pagata), sfondo bianco spento', () => {
    expect(AI_NEGOZI_ACCESA).toBe(false);
    expect(SFONDO_BIANCO_ACCESO).toBe(false);
  });

  it('la rotta rifiuta senza chiamare nessun fornitore', async () => {
    const res = await POST(
      new Request('http://localhost/api/image/remove-bg', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ image_base64: '/9j/4AAQSkZJRgABAQAAAQABAAA=', media_type: 'image/jpeg' }),
      }) as never,
    );
    expect(res.status).toBe(503);
    expect(JSON.stringify(await res.json())).toMatch(/non è ancora attivo/);
  });

  it('il campo foto non mostra il pulsante', async () => {
    const div = document.createElement('div');
    document.body.appendChild(div);
    const root = createRoot(div);
    await act(async () => {
      root.render(createElement(ProductImagesField, { value: ['https://x.test/focaccia.jpg'], onChange: () => undefined }));
    });
    expect(div.querySelectorAll('img').length).toBeGreaterThan(0);
    expect(div.textContent ?? '').not.toMatch(/Sfondo bianco/);
    await act(async () => root.unmount());
  });
});
