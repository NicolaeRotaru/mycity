// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { fireEvent } from '@testing-library/dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * onda3 R04-002 — LA FOTO DEL PACCO ROTTO NON STA PIÙ IN UN MAGAZZINO PUBBLICO.
 *
 * Il modulo del reso caricava le foto nel secchio pubblico `products`: chi aveva il link le
 * vedeva senza account e senza scadenza (spesso c'è l'etichetta col nome e l'indirizzo). La
 * migrazione 500 prepara il magazzino chiuso `returns`. Qui si prova la parte del sito:
 *   · quando `returns` ha la sua regola dichiarata, il modulo carica lì (`<cliente>/<ordine>/…`)
 *     e nel reso salva il riferimento «authenticated», non un indirizzo pubblico;
 *   · se il magazzino nel deposito non c'è ancora, ripiega su `products` (il cliente allega lo stesso);
 *   · la foto staccata dal modulo si toglie anche dall'archivio (prima restava orfana);
 *   · il negozio guarda la foto privata con un link a scadenza;
 *   · nessuno può dichiarare `returns` senza che la cancellazione dell'account lo svuoti.
 */
const stato = vi.hoisted(() => ({
  /** `null`: comanda la regola VERA di lib/storage/regole-secchi.ts; `true`/`false`: la si finge. */
  conosceIResi: null as boolean | null,
  caricamenti: [] as Array<{ secchio: string; cartella: string }>,
  manca: false,
  rimossi: [] as Array<{ secchio: string; percorsi: string[] }>,
  firmati: [] as Array<{ secchio: string; percorso: string }>,
  inviati: [] as unknown[],
}));

vi.mock('@/lib/storage/regole-secchi', async (orig) => {
  const vero = await orig<typeof import('@/lib/storage/regole-secchi')>();
  const vera = vero.secchioConosciuto('returns');
  const resi = vera
    ? vero.regolaDelSecchio('returns')
    : { ...vero.regolaDelSecchio('cod-proof'), nome: 'returns', pubblico: false, tettoNelDeposito: true };
  const conosce = () => stato.conosceIResi ?? vera;
  return {
    ...vero,
    secchioConosciuto: (n: string) => (n === 'returns' ? conosce() : vero.secchioConosciuto(n)),
    regolaDelSecchio: (n: string) => (n === 'returns' && conosce() ? resi : vero.regolaDelSecchio(n)),
    attributoAccept: (n?: string) => vero.attributoAccept(n === 'returns' && !vera ? 'products' : n),
  };
});
vi.mock('@/lib/storage/carica-immagine', async (orig) => ({
  ...(await orig<typeof import('@/lib/storage/carica-immagine')>()),
  caricaImmagine: async (_c: unknown, r: { secchio?: string; cartella?: string; userId?: string }) => {
    const secchio = r.secchio ?? 'products';
    stato.caricamenti.push({ secchio, cartella: String(r.cartella) });
    if (secchio === 'returns' && stato.manca) throw Object.assign(new Error('Bucket not found'), { statusCode: '404' });
    const percorso = `${r.userId}/${r.cartella}/1-foto.jpg`;
    return {
      percorso,
      publicUrl: secchio === 'products' ? `https://archivio.supabase.co/storage/v1/object/public/products/${percorso}` : '',
    };
  },
}));
vi.mock('@/lib/supabase/client', () => {
  const ordine = () => ({
    id: 'ordine-1', total_price: 30, delivered_at: new Date(Date.now() - 86_400_000).toISOString(),
    created_at: new Date(Date.now() - 2 * 86_400_000).toISOString(), delivery_status: 'DELIVERED',
    payment_method: 'card', stripe_payment_intent: 'pi_1', wallet_applied_cents: 0,
  });
  const catena = (tabella: string) => {
    const q: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'neq', 'in', 'limit', 'order']) q[m] = () => q;
    q.single = async () => ({ data: tabella === 'orders' ? ordine() : null, error: null });
    q.maybeSingle = q.single;
    q.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok, ko);
    return q;
  };
  return {
    supabase: {
      auth: {
        getUser: async () => ({ data: { user: { id: 'cliente-1' } } }),
        getSession: async () => ({ data: { session: { access_token: 't' } } }),
      },
      from: catena,
      storage: {
        from: (secchio: string) => ({
          remove: async (percorsi: string[]) => {
            stato.rimossi.push({ secchio, percorsi });
            return { data: [], error: null };
          },
          createSignedUrl: async (percorso: string) => {
            stato.firmati.push({ secchio, percorso });
            return { data: { signedUrl: `https://archivio.supabase.co/storage/v1/object/sign/${secchio}/${percorso}?token=t` }, error: null };
          },
        }),
      },
    },
  };
});
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k }));
vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'ordine-1' }), useRouter: () => ({ push: () => undefined }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/components/ConfirmDialog', () => ({ confirmDialog: async () => true }));

import PaginaReso from '@/app/orders/[id]/return/page';
import ReturnRequestCard from '@/components/seller/ReturnRequestCard';
import { percorsoFotoPrivata, riferimentoFotoPrivata, secchioMancante } from '@/lib/storage/foto-del-reso';
import { fotoDiCasa } from '@/lib/storage/foto-di-casa';
import { SECCHI_CON_FILE_PERSONALI } from '@/lib/account/cancellazione';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let c: HTMLDivElement;
const pausa = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function aspetta() { for (let i = 0; i < 6; i++) await pausa(); }
async function monta(el: Parameters<Root['render']>[0]) {
  c = document.createElement('div');
  document.body.appendChild(c);
  root = createRoot(c);
  await act(async () => root!.render(el));
  await aspetta();
}
async function allegaUnaFoto() {
  const campo = c.querySelector('input[type=file]') as HTMLInputElement;
  const foto = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'pacco.jpg', { type: 'image/jpeg' });
  await act(async () => { fireEvent.change(campo, { target: { files: [foto] } }); });
  await aspetta();
}
async function invia() {
  await act(async () => { (c.querySelector('input[type=radio][value=DAMAGED]') as HTMLInputElement).click(); });
  await aspetta();
  const bottone = [...c.querySelectorAll('button')].find((b) => /Invia richiesta di reso/.test(b.textContent ?? ''))!;
  await act(async () => { bottone.click(); });
  await aspetta();
}

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://archivio.supabase.co';
  stato.conosceIResi = null;
  stato.manca = false;
  stato.caricamenti = [];
  stato.rimossi = [];
  stato.firmati = [];
  stato.inviati = [];
  vi.stubGlobal('fetch', vi.fn(async (_u: string, init?: RequestInit) => {
    if (init?.body) stato.inviati.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify({ id: 'r1' }), { status: 201 });
  }));
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = null;
  c?.remove();
  vi.unstubAllGlobals();
});

describe('il riferimento della foto privata', () => {
  it('va e torna, sta in casa e non si fa usare per uscire dal magazzino', () => {
    const rif = riferimentoFotoPrivata('cliente-1/ordine-1/1-foto.jpg', 'https://archivio.supabase.co/');
    expect(rif).toBe('https://archivio.supabase.co/storage/v1/object/authenticated/returns/cliente-1/ordine-1/1-foto.jpg');
    expect(percorsoFotoPrivata(rif)).toBe('cliente-1/ordine-1/1-foto.jpg');
    expect(fotoDiCasa(rif), 'la rotta del reso deve accettarlo').toBe(true);
    expect(percorsoFotoPrivata('https://archivio.supabase.co/storage/v1/object/public/products/u/returns/o/f.jpg')).toBeNull();
    expect(percorsoFotoPrivata('https://archivio.supabase.co/storage/v1/object/authenticated/returns/u/../../kyc-docs/x.jpg')).toBeNull();
    // Il parser degli indirizzi risolve da solo anche «%2e%2e»: si resta comunque dentro `returns`.
    expect(percorsoFotoPrivata('https://archivio.supabase.co/storage/v1/object/authenticated/returns/u/%2e%2e/x.jpg')).toBe('x.jpg');
    expect(secchioMancante({ message: 'Bucket not found', statusCode: '404' })).toBe(true);
    expect(secchioMancante({ message: 'The object exceeded the maximum allowed size' })).toBe(false);
  });
});

describe('il modulo del reso', () => {
  it('con la regola VERA dei magazzini la foto va in returns e il reso salva l indirizzo authenticated', async () => {
    // Nessuna finta: comanda lib/storage/regole-secchi.ts (la 500 è applicata, letto il 3/12/2026).
    await monta(createElement(PaginaReso));
    await allegaUnaFoto();
    expect(stato.caricamenti, 'la foto del pacco rotto finisce ancora nel magazzino pubblico').toEqual([
      { secchio: 'returns', cartella: 'ordine-1' },
    ]);
    await invia();
    const inviate = (stato.inviati[0] as { photoUrls: string[] }).photoUrls;
    expect(inviate).toEqual(['https://archivio.supabase.co/storage/v1/object/authenticated/returns/cliente-1/ordine-1/1-foto.jpg']);
    expect(inviate.some((u) => u.includes('/object/public/')), 'nel reso è finito un indirizzo pubblico').toBe(false);
  });

  it('se `returns` perde la sua regola tutto torna com era: products, cartella returns/<ordine>', async () => {
    stato.conosceIResi = false;
    await monta(createElement(PaginaReso));
    await allegaUnaFoto();
    await invia();
    expect(stato.caricamenti).toEqual([{ secchio: 'products', cartella: 'returns/ordine-1' }]);
    expect((stato.inviati[0] as { photoUrls: string[] }).photoUrls).toEqual([
      'https://archivio.supabase.co/storage/v1/object/public/products/cliente-1/returns/ordine-1/1-foto.jpg',
    ]);
  });

  it('con la regola dichiarata la foto va nel magazzino chiuso e il reso salva il riferimento privato', async () => {
    stato.conosceIResi = true;
    await monta(createElement(PaginaReso));
    await allegaUnaFoto();
    expect(stato.caricamenti).toEqual([{ secchio: 'returns', cartella: 'ordine-1' }]);
    expect(stato.firmati, 'l anteprima di una foto privata si guarda con un link a scadenza').toEqual([
      { secchio: 'returns', percorso: 'cliente-1/ordine-1/1-foto.jpg' },
    ]);
    expect((c.querySelector('img[alt^="Foto 1"]') as HTMLImageElement).src).toContain('/object/sign/returns/');
    await invia();
    const inviate = (stato.inviati[0] as { photoUrls: string[] }).photoUrls;
    expect(inviate).toEqual(['https://archivio.supabase.co/storage/v1/object/authenticated/returns/cliente-1/ordine-1/1-foto.jpg']);
    expect(inviate.some((u) => u.includes('/object/public/')), 'nel reso è finito un indirizzo pubblico').toBe(false);
  });

  it('se il magazzino chiuso nel deposito non c è ancora, ripiega su products invece di lasciare il cliente senza foto', async () => {
    stato.conosceIResi = true;
    stato.manca = true;
    await monta(createElement(PaginaReso));
    await allegaUnaFoto();
    expect(stato.caricamenti).toEqual([
      { secchio: 'returns', cartella: 'ordine-1' },
      { secchio: 'products', cartella: 'returns/ordine-1' },
    ]);
    expect(c.querySelector('img[alt^="Foto 1"]')).toBeTruthy();
  });

  it('la foto staccata dal modulo si toglie anche dall archivio', async () => {
    stato.conosceIResi = false;
    await monta(createElement(PaginaReso));
    await allegaUnaFoto();
    const togli = c.querySelector('button[aria-label="Togli la foto 1"]') as HTMLButtonElement;
    await act(async () => { togli.click(); });
    await aspetta();
    expect(c.querySelector('img[alt^="Foto 1"]')).toBeNull();
    expect(stato.rimossi, 'la foto staccata resta nell archivio, raggiungibile da chi ha il link').toEqual([
      { secchio: 'products', percorsi: ['cliente-1/returns/ordine-1/1-foto.jpg'] },
    ]);
  });
});

describe('la scheda del reso del negozio', () => {
  const reso = (photo_urls: string[]) => ({
    id: 'r1', status: 'REJECTED', reason: 'DAMAGED', notes: null, photo_urls, refund_amount_cents: null,
    decision_notes: null, created_at: new Date().toISOString(),
  });

  it('la foto privata si guarda con un link a scadenza, quella vecchia pubblica come prima', async () => {
    const privata = riferimentoFotoPrivata('cliente-1/ordine-1/1-foto.jpg');
    const vecchia = 'https://archivio.supabase.co/storage/v1/object/public/products/cliente-1/returns/ordine-1/v.jpg';
    await monta(
      createElement(
        QueryClientProvider,
        { client: new QueryClient() },
        createElement(ReturnRequestCard, { ret: reso([privata, vecchia]), orderTotal: 30 } as never),
      ),
    );
    expect(stato.firmati).toEqual([{ secchio: 'returns', percorso: 'cliente-1/ordine-1/1-foto.jpg' }]);
    const immagini = [...c.querySelectorAll('img')].map((i) => (i as HTMLImageElement).src);
    expect(immagini.some((s) => s.includes('/object/sign/returns/cliente-1/ordine-1/1-foto.jpg'))).toBe(true);
    expect(immagini).toContain(vecchia);
    expect(immagini.some((s) => s.includes('/object/authenticated/')), 'il riferimento privato non si apre: serve il link').toBe(false);
  });
});

describe('il patto con la cancellazione dell account', () => {
  it('chi dichiara il magazzino dei resi lo fa svuotare anche dalla cancellazione', async () => {
    // La regola VERA dei magazzini, non quella finta di questo file.
    const { secchioConosciuto } = await vi.importActual<typeof import('@/lib/storage/regole-secchi')>('@/lib/storage/regole-secchi');
    expect(
      !secchioConosciuto('returns') || (SECCHI_CON_FILE_PERSONALI as readonly string[]).includes('returns'),
      '`returns` ha una regola in lib/storage/regole-secchi.ts ma la cancellazione dell account non lo svuota: ' +
        'aggiungerlo a SECCHI_CON_FILE_PERSONALI (lib/account/cancellazione.ts) e a SECCHI_SVUOTATI_DALL_APP (scripts/backup-db.sh)',
    ).toBe(true);
  });
});
