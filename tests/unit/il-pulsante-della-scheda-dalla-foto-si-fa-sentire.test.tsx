import { describe, it, expect, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

/** 5/12/2026 — Il pulsante della scheda dalla foto: nomi chiari e uno stato annunciato, senza «AI». */
vi.mock('@/lib/supabase/client', () => ({ supabase: { auth: { getSession: async () => ({ data: { session: null } }) } } }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock('@/components/seller/CameraCapture', () => ({ default: () => null }));

import PhotoFillButton from '@/components/seller/PhotoFillButton';

describe('PhotoFillButton', () => {
  it('ha una regione che annuncia lo stato e pulsanti che dicono a cosa servono', () => {
    const html = renderToStaticMarkup(createElement(PhotoFillButton, { onFilled: () => undefined }));
    expect(html).toMatch(/role="status"[^>]*aria-live="polite"/);
    expect(html).toMatch(/aria-label="Scatta le foto per scrivere la scheda/);
    expect(html).toMatch(/aria-label="Scegli dalla galleria le foto per scrivere la scheda/);
    expect(html).toContain('Scrivi la scheda dalla foto');
    expect(html.replace(/<[^>]+>/g, ' ')).not.toMatch(/\bAI\b|intelligenza artificiale|tecnologia/i);
  });
});
