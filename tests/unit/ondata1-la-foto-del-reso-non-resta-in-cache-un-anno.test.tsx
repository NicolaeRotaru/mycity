// @vitest-environment jsdom
/**
 * Ondata 1 (privacy-legale) — LA FOTO DEL RESO NON RESTA IN CACHE PER UN ANNO.
 *
 * Il difetto: la foto del pacco arrivato rotto (spesso con l'etichetta col nome e l'indirizzo del
 * cliente) finisce nel secchio PUBBLICO `products` finché il magazzino chiuso dei resi
 * (migrations/500) non è applicato e dichiarato. La cancellazione dell'account la toglie dal
 * deposito (lib/account/cancellazione.ts svuota `products/<cliente>/`), ma il modulo la caricava
 * senza dire per quanto tenerla in cache, e la porta `caricaImmagine` mette di serie UN ANNO
 * (`ANNO_IN_SECONDI`). Un file pubblico con un anno di cache resta servito dalle copie in cache
 * (rete di distribuzione e browser di chi l'ha aperta) anche dopo che il file vero non c'è più.
 *
 * La prova ESEGUE il modulo: allega una foto e guarda per quanto tempo la porta la farebbe tenere
 * in cache. Il tetto è lo stesso del link a scadenza della foto privata (`DURATA_LINK_FOTO_RESO`):
 * la foto ripiegata nel secchio pubblico non resta in giro più di quanto resterebbe quella privata.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { fireEvent } from '@testing-library/dom';

const stato = vi.hoisted(() => ({
  caricamenti: [] as Array<{ secchio: string; cacheEffettiva: string }>,
}));

// Qui si prova la foto RIPIEGATA nel secchio pubblico (`products`). Dal 3/12/2026 il modulo carica nel
// magazzino chiuso `returns` (provato in onda3-r04-002 e onda3-le-foto-dei-resi-nel-magazzino-chiuso-davvero):
// il ripiego resta, quando il magazzino nel deposito manca, e la sua cache resta corta.
vi.mock('@/lib/storage/foto-del-reso', async (orig) => ({
  ...(await orig<typeof import('@/lib/storage/foto-del-reso')>()),
  secchioDelleFotoDelReso: () => 'products',
}));
vi.mock('@/lib/storage/carica-immagine', async (orig) => {
  const vero = await orig<typeof import('@/lib/storage/carica-immagine')>();
  return {
    ...vero,
    caricaImmagine: async (_c: unknown, r: { secchio?: string; cartella?: string; userId?: string; cacheControl?: string }) => {
      const secchio = r.secchio ?? 'products';
      // Quello che la porta vera userebbe: il valore passato, o il suo valore di serie.
      stato.caricamenti.push({ secchio, cacheEffettiva: String(r.cacheControl ?? vero.ANNO_IN_SECONDI) });
      const percorso = `${r.userId}/${r.cartella}/1-foto.jpg`;
      return { percorso, publicUrl: `https://archivio.supabase.co/storage/v1/object/public/${secchio}/${percorso}` };
    },
  };
});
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
        from: () => ({
          remove: async () => ({ data: [], error: null }),
          createSignedUrl: async () => ({ data: { signedUrl: 'https://archivio.supabase.co/firmato' }, error: null }),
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
import { DURATA_LINK_FOTO_RESO } from '@/lib/storage/foto-del-reso';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let c: HTMLDivElement;
const pausa = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
async function aspetta() { for (let i = 0; i < 6; i++) await pausa(); }

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://archivio.supabase.co';
  stato.caricamenti = [];
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ rifiuto: null }), { status: 200 })));
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = null;
  c?.remove();
  vi.unstubAllGlobals();
});

describe('la foto allegata al reso', () => {
  it('non si fa tenere in cache più a lungo del link a scadenza della foto privata', async () => {
    c = document.createElement('div');
    document.body.appendChild(c);
    root = createRoot(c);
    await act(async () => root!.render(createElement(PaginaReso)));
    await aspetta();

    const campo = c.querySelector('input[type=file]') as HTMLInputElement;
    const foto = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'pacco.jpg', { type: 'image/jpeg' });
    await act(async () => { fireEvent.change(campo, { target: { files: [foto] } }); });
    await aspetta();

    expect(stato.caricamenti.length, 'la foto non è stata caricata: la prova non ha guardato niente').toBe(1);
    const { secchio, cacheEffettiva } = stato.caricamenti[0];
    expect(secchio).toBe('products');
    expect(
      Number(cacheEffettiva),
      `la foto del reso, pubblica, resta in cache ${cacheEffettiva} secondi: dopo la cancellazione dell'account ` +
        'le copie in cache continuano a mostrarla',
    ).toBeLessThanOrEqual(DURATA_LINK_FOTO_RESO);
  });
});
