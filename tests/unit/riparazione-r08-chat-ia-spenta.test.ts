/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act, type ComponentType } from 'react';
import { monta, testoVisibile } from './aiuti/monta-componente';
import { accendi, clicca } from './aiuti/schermo';

/**
 * R08-005 — SENZA LA CHIAVE DELL'IA IL FUMETTO DICEVA «RIPROVA CON SCATTI PIU' NITIDI» / «OPS».
 *
 * Con l'IA spenta o senza chiave le rotte rispondono 503 con codice SERVICE_UNAVAILABLE
 * (`ApiErrors.unavailable`): e' un segnale distinguibile. Qui i componenti sono montati davvero e
 * il server risponde come risponde senza chiave: il fumetto deve dire che l'assistente non e'
 * disponibile, e non mandare a rifare le foto. Un errore vero (500) resta com'era.
 */

const errori: string[] = [];
vi.mock('sonner', () => ({
  toast: Object.assign(() => {}, { error: (m: string) => { errori.push(String(m)); }, success: () => {}, warning: () => {} }),
}));

const globali = globalThis as Record<string, unknown>;
let fetchOriginale: typeof fetch;

// Il segnale senza un testo utile: solo il codice.
const SENZA_CHIAVE = { ok: false, error: { code: 'SERVICE_UNAVAILABLE' } };
// Quando il server dice il perche', si mostra quello (difetto chiuso il 6/9: «riprova domani» non diventa «riprova più tardi»).
const BUDGET = { ok: false, error: { code: 'SERVICE_UNAVAILABLE', message: 'Budget AI esaurito, riprova domani' } };
const GUASTO = { ok: false, error: { code: 'INTERNAL', message: 'Errore interno' } };

function rispondi(stato: number, corpo: unknown) {
  globalThis.fetch = (async () =>
    new Response(JSON.stringify(corpo), { status: stato, headers: { 'content-type': 'application/json' } })) as typeof fetch;
}
async function aspetta() {
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
}
async function scrivi(radice: HTMLElement, testo: string) {
  const area = radice.querySelector('textarea') as HTMLTextAreaElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, testo);
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const invia = (radice: HTMLElement) => radice.querySelector('button[aria-label="Invia"]') as HTMLButtonElement;
function pulsante(radice: HTMLElement, etichetta: string): HTMLButtonElement {
  const b = Array.from(radice.querySelectorAll('button')).find((x) => testoVisibile(x).includes(etichetta));
  if (!b) throw new Error(`nessun pulsante «${etichetta}» in: ${testoVisibile(radice)}`);
  return b as HTMLButtonElement;
}

beforeAll(() => {
  fetchOriginale = globalThis.fetch;
  if (!Element.prototype.scrollTo) Element.prototype.scrollTo = () => {};
});
beforeEach(() => {
  errori.length = 0;
  globali.__UTENTE__ = { id: 'forno-1' };
  globali.__GETTONE__ = 'gettone-di-prova';
  globali.__URL_PUBBLICO__ = (p: string) => `https://abcdefgh.supabase.co/storage/v1/object/public/products/${p}`;
});
afterEach(() => {
  globalThis.fetch = fetchOriginale;
  delete globali.__UTENTE__;
  delete globali.__GETTONE__;
  delete globali.__URL_PUBBLICO__;
  document.body.innerHTML = '';
});

describe('R08-005 IA spenta o senza chiave: il fumetto dice la verita', () => {
  describe('chat Assistenza (SupportProductAssistant)', () => {
    let Chat: ComponentType<Record<string, unknown>>;
    beforeAll(async () => {
      Chat = (await monta('components/SupportProductAssistant.tsx')).default as ComponentType<Record<string, unknown>>;
    }, 60000);

    it('la chat: «non e\' disponibile», non «Ops, qualcosa e\' andato storto»', async () => {
      rispondi(503, SENZA_CHIAVE);
      const s = accendi(Chat);
      await scrivi(s.radice, 'metti a 4,90 il pane');
      await act(async () => { clicca(invia(s.radice)); });
      await aspetta();
      const t = testoVisibile(s.radice);
      expect(t).toMatch(/non è disponibile/i);
      expect(t).not.toContain('Ops');
      s.smonta();
    });

    it('le foto: «non e\' disponibile», non «Riprova con scatti piu nitidi»', async () => {
      rispondi(503, SENZA_CHIAVE);
      const s = accendi(Chat);
      const input = s.radice.querySelector<HTMLInputElement>('input[type="file"]')!;
      const files = [new File([new Uint8Array([1, 2, 3])], 'pane.jpg', { type: 'image/jpeg' })];
      Object.defineProperty(input, 'files', { value: files, configurable: true });
      // Il caricamento delle foto passa dal magazzino: qui si risponde alla sola rotta della chat.
      await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
      for (let i = 0; i < 60 && !testoVisibile(s.radice).includes('Crea nuovo prodotto da queste foto'); i++) await aspetta();
      await act(async () => { clicca(pulsante(s.radice, 'Crea nuovo prodotto da queste foto')); });
      await aspetta();
      const t = testoVisibile(s.radice);
      expect(t).toMatch(/non è disponibile/i);
      expect(t).not.toMatch(/scatti più nitidi/i);
      s.smonta();
    });

    it('budget esaurito: il testo del server, non «riprova più tardi» (chat e foto)', async () => {
      rispondi(503, BUDGET);
      const s = accendi(Chat);
      await scrivi(s.radice, 'metti a 4,90 il pane');
      await act(async () => { clicca(invia(s.radice)); });
      await aspetta();
      let t = testoVisibile(s.radice);
      expect(t).toContain('Budget AI esaurito, riprova domani');
      expect(t).not.toMatch(/riprova più tardi/i);
      expect(errori.join(' | ')).toContain('Budget AI esaurito, riprova domani');
      s.smonta();
      // Le foto.
      const s2 = accendi(Chat);
      const input = s2.radice.querySelector<HTMLInputElement>('input[type="file"]')!;
      Object.defineProperty(input, 'files', { value: [new File([new Uint8Array([1])], 'pane.jpg', { type: 'image/jpeg' })], configurable: true });
      await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
      for (let i = 0; i < 60 && !testoVisibile(s2.radice).includes('Crea nuovo prodotto da queste foto'); i++) await aspetta();
      await act(async () => { clicca(pulsante(s2.radice, 'Crea nuovo prodotto da queste foto')); });
      await aspetta();
      t = testoVisibile(s2.radice);
      expect(t).toContain('Budget AI esaurito, riprova domani');
      expect(t).not.toMatch(/riprova più tardi|scatti più nitidi/i);
      s2.smonta();
    });

    it('un guasto vero (500) resta il messaggio di prima', async () => {
      rispondi(500, GUASTO);
      const s = accendi(Chat);
      await scrivi(s.radice, 'metti a 4,90 il pane');
      await act(async () => { clicca(invia(s.radice)); });
      await aspetta();
      expect(testoVisibile(s.radice)).toContain('Ops, qualcosa è andato storto');
      s.smonta();
    });
  });

  describe('chat nella scheda prodotto (ProductChatAssistant)', () => {
    let Chat: ComponentType<Record<string, unknown>>;
    beforeAll(async () => {
      Chat = (await monta('components/seller/ProductChatAssistant.tsx')).default as ComponentType<Record<string, unknown>>;
    }, 60000);
    const proprieta = {
      product: {
        name: 'Pane', description: '', price: 4, compareAtPrice: null, unit: 'pezzo', condition: '', stock: 3,
        unlimitedStock: false, categorySlug: 'alimentari', subcategoryName: null, tags: [], attributes: {}, status: 'draft',
      },
      attributeSchema: [], topCategories: [], imageUrls: [], onApplyPatch: () => ({ cambiati: [], daControllare: [] }),
    };
    async function aperta() {
      const s = accendi(Chat, proprieta);
      await act(async () => { clicca(pulsante(s.radice, 'Modifica con')); });
      return s;
    }

    it('senza chiave: «non e\' disponibile», non «Ops»', async () => {
      rispondi(503, SENZA_CHIAVE);
      const s = await aperta();
      await scrivi(s.radice, 'metti a 4,90');
      await act(async () => { clicca(invia(s.radice)); });
      await aspetta();
      const t = testoVisibile(s.radice);
      expect(t).toMatch(/non è disponibile/i);
      expect(t).not.toContain('Ops');
      s.smonta();
    });

    it('budget esaurito: il testo del server, non «riprova più tardi»', async () => {
      rispondi(503, BUDGET);
      const s = await aperta();
      await scrivi(s.radice, 'metti a 4,90');
      await act(async () => { clicca(invia(s.radice)); });
      await aspetta();
      const t = testoVisibile(s.radice);
      expect(t).toContain('Budget AI esaurito, riprova domani');
      expect(t).not.toMatch(/riprova più tardi/i);
      expect(errori.join(' | ')).toContain('Budget AI esaurito, riprova domani');
      s.smonta();
    });

    it('un guasto vero (500) resta «Ops»', async () => {
      rispondi(500, GUASTO);
      const s = await aperta();
      await scrivi(s.radice, 'metti a 4,90');
      await act(async () => { clicca(invia(s.radice)); });
      await aspetta();
      expect(testoVisibile(s.radice)).toContain('Ops, qualcosa è andato storto');
      s.smonta();
    });
  });
});
