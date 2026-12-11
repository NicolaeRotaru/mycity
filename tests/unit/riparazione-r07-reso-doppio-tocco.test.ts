// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * 11/12/2026 — IL MODULO DI RESO SI POTEVA INVIARE DUE VOLTE CON UN DOPPIO TOCCO VELOCE.
 *
 * Il tasto «Invia richiesta di reso» si spegneva solo al disegno dopo `setSubmitting(true)`: due
 * tocchi ravvicinati arrivavano entrambi a `submit()` e partivano due richieste. La seconda trovava
 * il reso appena aperto dalla prima e tornava con un errore, e il cliente leggeva «Richiesta di reso
 * inviata» e subito dopo l'errore. Queste prove diventano rosse se un doppio tocco torna a mandare
 * due richieste, o se dopo il successo un altro tocco ne manda una seconda.
 *
 * Finti sul modello di tests/unit/riparazione-r06-reso-modulo-articolo.test.tsx; l'orologio è finto.
 */
const stato = vi.hoisted(() => ({
  lettura: { data: null as unknown, error: null as unknown },
  invii: [] as Array<{ corpo: Record<string, unknown>; rispondi: (r: Response) => void }>,
}));
const router = vi.hoisted(() => ({ push: vi.fn() }));
const avvisi = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'o1' }), useRouter: () => router }));
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k }));
vi.mock('sonner', () => ({ toast: avvisi }));
vi.mock('@/components/ConfirmDialog', () => ({ confirmDialog: vi.fn(async () => true) }));
vi.mock('@/lib/storage/carica-immagine', () => ({ caricaImmagine: vi.fn() }));
vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: 'b1' } } }), getSession: async () => ({ data: { session: null } }) },
    from: (t: string) =>
      t === 'orders'
        ? { select: () => ({ eq: () => ({ single: async () => stato.lettura }) }) }
        : { select: () => ({ eq: () => ({ in: () => ({ limit: async () => ({ data: [], error: null }) }) }) }) },
  },
}));

import NewReturnPage from '@/app/orders/[id]/return/page';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let c: HTMLDivElement;

const ADESSO = new Date('2026-12-11T10:00:00+01:00');
const ORDINE = {
  id: 'o1', total_price: 20, delivery_status: 'DELIVERED', delivered_at: '2026-12-09T10:00:00+01:00',
  created_at: '2026-12-08T10:00:00+01:00', payment_method: 'card', payment_status: 'PAID',
  stripe_payment_intent: 'pi_1', wallet_applied_cents: 0,
  order_items: [{ id: '11111111-1111-4111-8111-111111111111', quantity: 1, unit_price: 20, product_name: 'Miele di acacia', products: null }],
};
const pausa = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

async function monta() {
  c = document.createElement('div');
  document.body.appendChild(c);
  root = createRoot(c);
  await act(async () => root.render(createElement(NewReturnPage)));
  await pausa();
  await pausa();
}
const tasto = () =>
  Array.from(c.querySelectorAll('button')).find((b) => /Invia richiesta|Scegli il motivo|sending/.test(b.textContent ?? '')) as HTMLButtonElement;
const radio = (name: string, value: string) =>
  c.querySelector(`input[type=radio][name=${name}][value="${value}"]`) as HTMLInputElement | null;
const inviiDelReso = () => stato.invii;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(ADESSO);
  stato.lettura = { data: ORDINE, error: null };
  stato.invii = [];
  router.push.mockReset();
  avvisi.success.mockReset();
  avvisi.error.mockReset();
  vi.stubGlobal('fetch', vi.fn((url: string, init?: { method?: string; body?: string }) => {
    if (url === '/api/returns/create' && init?.method === 'POST') {
      // La richiesta resta in volo finché la prova non risponde.
      return new Promise<Response>((rispondi) => {
        stato.invii.push({ corpo: init?.body ? JSON.parse(init.body) : {}, rispondi });
      });
    }
    // La domanda su «Ho cambiato idea» e ogni altra lettura: nessun rifiuto.
    return Promise.resolve(new Response(JSON.stringify({ rifiuto: null }), { status: 200 }));
  }));
});
afterEach(async () => {
  await act(async () => root.unmount());
  c.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function sceltoIlMotivo() {
  await monta();
  await act(async () => { radio('reason', 'DAMAGED')?.click(); });
  expect(tasto()?.disabled, 'controprova: il tasto di invio si deve poter premere').toBe(false);
}

describe('il modulo di reso parte una volta sola', () => {
  it('un doppio tocco veloce manda una sola richiesta', async () => {
    await sceltoIlMotivo();
    const bottone = tasto();
    // Due tocchi prima che la pagina si ridisegni.
    await act(async () => {
      bottone.click();
      bottone.click();
    });
    expect(inviiDelReso(), 'il doppio tocco ha mandato due richieste di reso').toHaveLength(1);
    expect(inviiDelReso()[0].corpo).toMatchObject({ orderId: 'o1', reason: 'DAMAGED' });
  });

  it('dopo il successo non arriva un errore: un altro tocco non manda una seconda richiesta', async () => {
    await sceltoIlMotivo();
    const bottone = tasto();
    await act(async () => {
      bottone.click();
      bottone.click();
    });
    await act(async () => {
      inviiDelReso()[0].rispondi(new Response(JSON.stringify({ id: 'r1' }), { status: 201 }));
      for (const altro of inviiDelReso().slice(1)) {
        altro.rispondi(new Response(JSON.stringify({ error: 'C’è già una richiesta di reso aperta per questo ordine' }), { status: 409 }));
      }
    });
    await pausa();
    expect(avvisi.success).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenCalledWith('/orders/o1');

    // Mentre la pagina porta all'ordine il tasto resta spento: un tocco in più non parte.
    await act(async () => { tasto()?.click(); });
    await pausa();
    expect(inviiDelReso(), 'dopo il successo è partita un altra richiesta').toHaveLength(1);
    expect(avvisi.error, 'il cliente legge un errore dopo aver letto il successo').not.toHaveBeenCalled();
  });

  it('se la richiesta cade si può riprovare', async () => {
    await sceltoIlMotivo();
    await act(async () => { tasto().click(); });
    await act(async () => {
      inviiDelReso()[0].rispondi(new Response(JSON.stringify({ error: 'Servizio non disponibile' }), { status: 503 }));
    });
    await pausa();
    expect(avvisi.error).toHaveBeenCalledTimes(1);
    expect(tasto()?.disabled).toBe(false);
    await act(async () => { tasto().click(); });
    expect(inviiDelReso()).toHaveLength(2);
  });
});
