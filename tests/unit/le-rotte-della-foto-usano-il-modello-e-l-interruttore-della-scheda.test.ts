import { describe, it, expect, beforeEach, vi } from 'vitest';

/**
 * 5/12/2026 — Le rotte della foto, con la scheda dalla foto pronta da accendere.
 * Rosse senza la correzione: la rotta spenta deve fermarsi prima del modello; acceso, la
 * chiamata deve portare modello, strumento, negozio e spazio per un'etichetta lunga; una foto
 * troppo pesante deve dire 413 e non «JSON non valido»; le categorie non lette si dicono.
 */

const stato = vi.hoisted(() => ({ attiva: true }));
vi.mock('@/lib/scheda-dalla-foto', () => ({
  get SCHEDA_DALLA_FOTO_ATTIVA() { return stato.attiva; },
  STRUMENTO_SCHEDA_DALLA_FOTO: 'scheda-dalla-foto',
}));

const FAKE_USER = { id: 'seller-9', email: 's@x.com' };
vi.mock('@/lib/api/middleware', () => ({
  withSellerAuth: (handler: (ctx: { user: typeof FAKE_USER; req: Request }) => unknown) =>
    (req: Request) => handler({ user: FAKE_USER, req }),
}));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/digitalizzazione/strumenti-usati', () => ({ segnaSchedaDallaFoto: vi.fn(async () => undefined) }));

const erroreCategorie = vi.hoisted(() => ({ valore: null as null | { code: string } }));
vi.mock('@/lib/supabase/server', () => ({
  getServerSupabase: vi.fn(() => ({
    from: () => ({
      select: () => ({ eq: () => ({ is: () => ({ single: () => Promise.resolve({ data: { id: 'cat-1' }, error: null }) }) }) }),
    }),
  })),
  getAdminSupabase: vi.fn(() => ({
    from: () => ({
      select: () => ({ order: () => Promise.resolve({ data: erroreCategorie.valore ? null : [], error: erroreCategorie.valore }) }),
    }),
  })),
}));

const runMessageMock = vi.fn();
vi.mock('@/lib/ai/run', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/ai/run')>();
  return { ...actual, runMessage: (...a: unknown[]) => runMessageMock(...a) };
});

import { POST } from '@/app/api/vision/extract-product/route';
import { POST as POST_MULTI } from '@/app/api/vision/extract-products/route';
import { __resetRateLimitBuckets } from '@/lib/rate-limit';
import { MODELS } from '@/lib/ai/client';
import { TETTO_JSON_CON_FOTO } from '@/lib/api/corpo';

const JPEG_VERO = '/9j/4AAQSkZJRgABAQAAAQABAAA=';
const TOOL = {
  name: 'Biscotti al burro', description: 'Biscotti', category_slug: 'alimentari', suggested_price_eur: 3.5,
  image_quality: { score: 0.9 }, alt_text: 'Biscotti', policy_ok: true, confidence: 0.9,
};

function req(url: string, body: unknown): never {
  return new Request(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) }) as never;
}
const una = (body: unknown) => req('http://localhost/api/vision/extract-product', body);

beforeEach(() => {
  vi.clearAllMocks();
  __resetRateLimitBuckets();
  stato.attiva = true;
  erroreCategorie.valore = null;
  vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-test');
  runMessageMock.mockResolvedValue({ toolInput: TOOL });
});

describe('extract-product con l interruttore della scheda', () => {
  it('spenta: 503 e il modello non viene chiamato', async () => {
    stato.attiva = false;
    const res = await POST(una({ image_base64: JPEG_VERO, media_type: 'image/jpeg' }));
    expect(res.status).toBe(503);
    expect(runMessageMock).not.toHaveBeenCalled();
  });

  it('accesa: modello della scheda, strumento, negozio e spazio per un etichetta lunga', async () => {
    const res = await POST(una({ image_base64: JPEG_VERO, media_type: 'image/jpeg' }));
    expect(res.status).toBe(200);
    const args = runMessageMock.mock.calls[0][0];
    expect(args.model).toBe(MODELS.scheda);
    expect(args.strumento).toBe('scheda-dalla-foto');
    expect(args.negozioId).toBe('seller-9');
    expect(args.max_tokens).toBeGreaterThanOrEqual(3000);
  });

  it('il secondo giro (poco sicuro) pensa poco, ha spazio, ed entra nel tetto del negozio', async () => {
    runMessageMock
      .mockResolvedValueOnce({ toolInput: { ...TOOL, confidence: 0.3 } })
      .mockResolvedValueOnce({ toolInput: { ...TOOL, confidence: 0.9 } });
    await POST(una({ image_base64: JPEG_VERO, media_type: 'image/jpeg' }));
    const verifica = runMessageMock.mock.calls[1][0];
    expect(verifica.effort).toBe('low');
    expect(verifica.max_tokens).toBeGreaterThanOrEqual(4000);
    expect(verifica.negozioId).toBe('seller-9');
    expect(verifica.strumento).toBe('scheda-dalla-foto');
  });

  it('il secondo giro dal web non porta allergeni che l etichetta non diceva', async () => {
    runMessageMock
      .mockResolvedValueOnce({ toolInput: { ...TOOL, confidence: 0.3, attributes: { marca: 'X' } } })
      .mockResolvedValueOnce({ toolInput: { ...TOOL, confidence: 0.9, attributes: { marca: 'Y', allergeni: 'Glutine, Latte' } } });
    const res = await POST(una({ image_base64: JPEG_VERO, media_type: 'image/jpeg' }));
    const json = await res.json();
    expect(json.attributes.allergeni).toBeUndefined();
    expect(json.attributes.marca).toBe('Y');
  });

  it('una foto troppo pesante risponde 413 con parole sue, non «JSON non valido»', async () => {
    const enorme = 'A'.repeat(TETTO_JSON_CON_FOTO + 10);
    const res = await POST(una({ image_base64: enorme, media_type: 'image/jpeg' }));
    expect(res.status).toBe(413);
    expect(JSON.stringify(await res.json())).toMatch(/troppo pesanti/);
  });

  it('cinque foto: il messaggio dice il massimo, non «formato sbagliato»', async () => {
    const img = { image_base64: JPEG_VERO, media_type: 'image/jpeg' };
    const res = await POST(una({ images: [img, img, img, img, img] }));
    expect(res.status).toBe(400);
    expect(JSON.stringify(await res.json())).toMatch(/massimo 4 foto/);
  });
});

describe('extract-products', () => {
  const img = { image_base64: JPEG_VERO, media_type: 'image/jpeg' };
  it('usa il modello della scheda e il tetto del negozio', async () => {
    runMessageMock.mockResolvedValue({ toolInput: { products: [{ ...TOOL, image_indexes: [0] }] } });
    await POST_MULTI(req('http://localhost/api/vision/extract-products', { images: [img, img] }));
    const args = runMessageMock.mock.calls[0][0];
    expect(args.model).toBe(MODELS.scheda);
    expect(args.negozioId).toBe('seller-9');
  });

  it('se le categorie non si leggono lo dice al negozio', async () => {
    erroreCategorie.valore = { code: '57014' };
    runMessageMock.mockResolvedValue({ toolInput: { products: [{ ...TOOL, image_indexes: [0] }] } });
    const res = await POST_MULTI(req('http://localhost/api/vision/extract-products', { images: [img, img] }));
    const json = await res.json();
    expect(json.avviso).toMatch(/categorie/);
  });
});

describe('la conservazione si legge solo sull etichetta', () => {
  it('il secondo giro dal web non cambia «frigorifero» in «temperatura ambiente»', async () => {
    runMessageMock
      .mockResolvedValueOnce({ toolInput: { ...TOOL, confidence: 0.3, attributes: { conservazione: 'Frigorifero' } } })
      .mockResolvedValueOnce({ toolInput: { ...TOOL, confidence: 0.9, attributes: { conservazione: 'Temperatura ambiente' } } });
    const json = await (await POST(una({ image_base64: JPEG_VERO, media_type: 'image/jpeg' }))).json();
    expect(json.attributes.conservazione).toBe('Frigorifero');
  });

  it('se l etichetta non la diceva, quella del web non entra', async () => {
    runMessageMock
      .mockResolvedValueOnce({ toolInput: { ...TOOL, confidence: 0.3, attributes: {} } })
      .mockResolvedValueOnce({ toolInput: { ...TOOL, confidence: 0.9, attributes: { Conservazione: 'Temperatura ambiente' } } });
    const json = await (await POST(una({ image_base64: JPEG_VERO, media_type: 'image/jpeg' }))).json();
    expect(json.attributes.Conservazione).toBeUndefined();
  });

  it('la rotta della foto, senza modello, non dice «AI»', async () => {
    runMessageMock.mockResolvedValueOnce({ toolInput: undefined });
    const testo = JSON.stringify(await (await POST(una({ image_base64: JPEG_VERO, media_type: 'image/jpeg' }))).json());
    expect(testo).not.toMatch(/\bAI\b/);
  });
});
