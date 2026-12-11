/**
 * 11/12/2026 — Bing scopriva una pagina nuova solo ripassando la mappa. Queste prove girano il
 * codice vero dell'avviso IndexNow con la rete finta: senza lib/seo/indexnow.ts e la rotta della
 * chiave, diventano rosse.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { avvisaIndexNow, corpoIndexNow, INDIRIZZO_INDEXNOW, percorsoNegozio, percorsoProdotto } from '@/lib/seo/indexnow';
import { GET as chiaveGET } from '@/app/indexnow-key.txt/route';

const CHIAVE = 'a1b2c3d4-e5f6-7890-abcd-ef0123456789';
const SITO = 'https://mycity.example';

describe('IndexNow: l\'avviso a Bing quando nasce una pagina', () => {
  let finto: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    finto = vi.fn(async () => new Response('', { status: 202 }));
    vi.stubGlobal('fetch', finto);
    vi.stubEnv('NEXT_PUBLIC_APP_URL', SITO);
    vi.stubEnv('INDEXNOW_KEY', CHIAVE);
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('NEXT_PUBLIC_VERCEL_ENV', 'production');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('con la chiave fa un POST ad api.indexnow.org col corpo giusto', async () => {
    const esito = await avvisaIndexNow([percorsoProdotto('p-1'), percorsoNegozio('s-1')]);
    expect(esito).toEqual({ inviato: true, stato: 202, indirizzi: 2 });
    expect(finto).toHaveBeenCalledTimes(1);
    const [url, init] = finto.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(INDIRIZZO_INDEXNOW);
    expect(url).toBe('https://api.indexnow.org/indexnow');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({
      host: 'mycity.example',
      key: CHIAVE,
      keyLocation: `${SITO}/indexnow-key.txt`,
      urlList: [`${SITO}/product/p-1`, `${SITO}/store/s-1`],
    });
  });

  it('senza chiave non chiama la rete', async () => {
    vi.stubEnv('INDEXNOW_KEY', '');
    const esito = await avvisaIndexNow([percorsoProdotto('p-1')]);
    expect(esito.inviato).toBe(false);
    expect(finto).not.toHaveBeenCalled();
  });

  it('con una chiave di forma sbagliata non chiama la rete', async () => {
    vi.stubEnv('INDEXNOW_KEY', 'corta');
    expect((await avvisaIndexNow([percorsoProdotto('p-1')])).inviato).toBe(false);
    expect(finto).not.toHaveBeenCalled();
  });

  it('se il sito non è su https (computer di chi sviluppa) non chiama la rete', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'http://localhost:3000');
    expect((await avvisaIndexNow([percorsoProdotto('p-1')])).inviato).toBe(false);
    expect(finto).not.toHaveBeenCalled();
  });

  it('in anteprima non chiama la rete', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    expect((await avvisaIndexNow([percorsoProdotto('p-1')])).inviato).toBe(false);
    expect(finto).not.toHaveBeenCalled();
  });

  it('un indirizzo di un altro dominio viene scartato, i doppioni tolti', () => {
    const corpo = corpoIndexNow(
      ['/product/p-1', `${SITO}/product/p-1`, 'https://altro.example/product/x', 'http://mycity.example/store/s'],
      SITO,
      CHIAVE,
    );
    expect(corpo.urlList).toEqual([`${SITO}/product/p-1`]);
  });

  it('si ferma a 10.000 indirizzi', () => {
    const tanti = Array.from({ length: 10_050 }, (_, i) => `/product/p-${i}`);
    expect(corpoIndexNow(tanti, SITO, CHIAVE).urlList).toHaveLength(10_000);
  });

  it('se la rete sbaglia non lancia', async () => {
    finto.mockRejectedValueOnce(new Error('rete giù'));
    await expect(avvisaIndexNow([percorsoProdotto('p-1')])).resolves.toEqual({ inviato: false, motivo: 'errore di rete' });
  });

  it('la pagina della chiave risponde con la chiave in testo semplice', async () => {
    const r = chiaveGET();
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toContain('text/plain');
    expect(await r.text()).toBe(CHIAVE);
  });

  it('senza chiave valida la pagina della chiave è 404', () => {
    vi.stubEnv('INDEXNOW_KEY', '');
    expect(chiaveGET().status).toBe(404);
    vi.stubEnv('INDEXNOW_KEY', 'no/valida!');
    expect(chiaveGET().status).toBe(404);
  });
});
