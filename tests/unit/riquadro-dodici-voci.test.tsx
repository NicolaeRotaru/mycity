/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, afterEach } from 'vitest';
import { act, type ComponentType } from 'react';
import { monta, testoVisibile } from './aiuti/monta-componente';
import { accendi } from './aiuti/schermo';

/**
 * 4/12/2026 — IL RIQUADRO «LA TUA ATTIVITÀ SU 12 VOCI» NEL PANNELLO DEL NEGOZIO.
 *
 * Il conto sta in lib/digitalizzazione/dodici-voci.ts (con la sua prova). Qui si guarda quello
 * che il negoziante vede davvero: il numero, il passo che gli porta un abbonamento, e che il
 * riquadro tace quando non sa se il negozio ha già pagato un abbonamento.
 */

type Riquadro = ComponentType<Record<string, unknown>>;
const g = globalThis as unknown as Record<string, unknown>;

afterEach(() => {
  delete g.__DATI_QUERY__;
  delete g.__ESITO_QUERY__;
});

async function aspetta(fine: () => boolean, ms: number): Promise<void> {
  const limite = Date.now() + ms;
  while (Date.now() < limite && !fine()) {
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  }
}

const chiave = (o: { queryKey?: unknown[] }) => (o.queryKey ?? []).join('/');

describe('il riquadro delle dodici voci', () => {
  it('Pane Quotidiano ha venduto e non ha abbonamento: vede 2 su 12, e che con un abbonamento può arrivare a 5', async () => {
    const R = (await monta('components/seller/RiquadroDodiciVoci.tsx')).default as Riquadro;
    g.__DATI_QUERY__ = (o: { queryKey?: unknown[] }) =>
      chiave(o).includes('preventivo-agenzia') ? { attivo: null } : chiave(o).includes('canali') ? {} : undefined;
    const s = accendi(R, { haVenduto: true });
    await aspetta(() => /su 12/.test(testoVisibile(s.radice)), 4000);
    const t = testoVisibile(s.radice);
    const punti = s.radice.querySelector('[data-testid="dodici-voci-punti"]')?.textContent;
    const link = s.radice.querySelector('a[href="/seller/abbonamento"]');
    s.smonta();
    expect(punti).toBe('2');
    expect(t).toMatch(/Con un abbonamento puoi guadagnarne 3\s*e arrivare a 5\s*su 12/);
    expect(link, 'manca il passo verso gli abbonamenti').not.toBeNull();
    expect(t).toMatch(/non un certificato/);
  }, 120000);

  it('col Base pagato e sito e Instagram scritti: 5 su 12, livello base, nessun invito a pagare', async () => {
    const R = (await monta('components/seller/RiquadroDodiciVoci.tsx')).default as Riquadro;
    g.__DATI_QUERY__ = (o: { queryKey?: unknown[] }) =>
      chiave(o).includes('preventivo-agenzia')
        ? { attivo: { fascia: 'base', stato: 'active', rinnovoIl: null } }
        : chiave(o).includes('canali') ? { website: 'https://www.panequotidiano.it', instagram: 'panequotidiano' } : undefined;
    const s = accendi(R, { haVenduto: true });
    await aspetta(() => /su 12/.test(testoVisibile(s.radice)), 4000);
    const t = testoVisibile(s.radice);
    const punti = s.radice.querySelector('[data-testid="dodici-voci-punti"]')?.textContent;
    const link = s.radice.querySelector('a[href="/seller/abbonamento"]');
    s.smonta();
    expect(punti).toBe('5');
    expect(t).toMatch(/Livello base raggiunto/);
    expect(link, 'chi ha già l’abbonamento non deve vedere l’invito a sceglierne uno').toBeNull();
  }, 120000);

  it('un abbonamento regalato non conta come servizio pagato, e non arriva l’invito a sceglierne uno', async () => {
    const R = (await monta('components/seller/RiquadroDodiciVoci.tsx')).default as Riquadro;
    g.__DATI_QUERY__ = (o: { queryKey?: unknown[] }) =>
      chiave(o).includes('preventivo-agenzia')
        ? { attivo: { fascia: 'premium', stato: 'active', rinnovoIl: null, incluso: true } }
        : chiave(o).includes('canali') ? {} : undefined;
    const s = accendi(R, { haVenduto: true });
    await aspetta(() => /su 12/.test(testoVisibile(s.radice)), 4000);
    const punti = s.radice.querySelector('[data-testid="dodici-voci-punti"]')?.textContent;
    const link = s.radice.querySelector('a[href="/seller/abbonamento"]');
    s.smonta();
    expect(punti).toBe('2');
    expect(link).toBeNull();
  }, 120000);

  it('abbonamento in ritardo di pagamento: conta come pagato, e nessun invito a sceglierne uno', async () => {
    const R = (await monta('components/seller/RiquadroDodiciVoci.tsx')).default as Riquadro;
    g.__DATI_QUERY__ = (o: { queryKey?: unknown[] }) =>
      chiave(o).includes('preventivo-agenzia')
        ? { attivo: { fascia: 'business', stato: 'past_due', rinnovoIl: null } }
        : chiave(o).includes('canali') ? {} : undefined;
    const s = accendi(R, { haVenduto: true });
    await aspetta(() => /su 12/.test(testoVisibile(s.radice)), 4000);
    const punti = s.radice.querySelector('[data-testid="dodici-voci-punti"]')?.textContent;
    const link = s.radice.querySelector('a[href="/seller/abbonamento"]');
    s.smonta();
    expect(punti).toBe('3');
    expect(link, 'chi sta pagando in ritardo ha già l’abbonamento: niente invito').toBeNull();
  }, 120000);

  it('mentre l’abbonamento si sta leggendo, il riquadro non si disegna', async () => {
    const R = (await monta('components/seller/RiquadroDodiciVoci.tsx')).default as Riquadro;
    g.__DATI_QUERY__ = () => undefined;
    g.__ESITO_QUERY__ = (o: { queryKey?: unknown[] }) => (chiave(o).includes('preventivo-agenzia') ? { isLoading: true } : {});
    const s = accendi(R, { haVenduto: true });
    await act(async () => { await new Promise((r) => setTimeout(r, 100)); });
    const t = testoVisibile(s.radice);
    s.smonta();
    expect(t).not.toMatch(/su 12/);
  }, 120000);

  it('se l’abbonamento non si legge, il riquadro non si disegna: niente numero sbagliato', async () => {
    const R = (await monta('components/seller/RiquadroDodiciVoci.tsx')).default as Riquadro;
    g.__DATI_QUERY__ = () => undefined;
    g.__ESITO_QUERY__ = (o: { queryKey?: unknown[] }) => (chiave(o).includes('preventivo-agenzia') ? { isError: true } : {});
    const s = accendi(R, { haVenduto: true });
    await act(async () => { await new Promise((r) => setTimeout(r, 100)); });
    const t = testoVisibile(s.radice);
    s.smonta();
    expect(t).not.toMatch(/su 12/);
  }, 120000);

  it('con le fondamenta: le vendite oltre l’1% e la linea contano, e dentro «Vedi le 12 voci» c’è il modulo dei tre numeri', async () => {
    const R = (await monta('components/seller/RiquadroDodiciVoci.tsx')).default as Riquadro;
    g.__DATI_QUERY__ = (o: { queryKey?: unknown[] }) =>
      chiave(o).includes('preventivo-agenzia')
        ? { attivo: null }
        : chiave(o).includes('dodici-voci')
          ? {
              numeriDisponibili: true,
              dichiarati: { incassoAnnuoEuro: 150000, lineaMbps: 100, personeCheLavorano: 1 },
              fondamenta: { incassoAnnuoEuro: 150000, lineaMbps: 100, personeCheLavorano: 1, venditeOnlineAnnoCents: 200000, collaboratoriAttivi: 0, gestionaleConCassa: false, schedaDallaFotoUsata: false },
            }
          : chiave(o).includes('canali') ? {} : undefined;
    const s = accendi(R, { haVenduto: true });
    await aspetta(() => /su 12/.test(testoVisibile(s.radice)), 4000);
    const punti = s.radice.querySelector('[data-testid="dodici-voci-punti"]')?.textContent;
    const modulo = s.radice.querySelector('[data-testid="numeri-del-negozio"]');
    const campo = s.radice.querySelector('#numeri-incassoAnnuoEuro') as HTMLInputElement | null;
    s.smonta();
    // analisi, clienti, vendite ai privati, vendite oltre l'1%, persone (da solo), linea.
    expect(punti).toBe('6');
    expect(modulo, 'manca il modulo dei numeri').not.toBeNull();
    expect(campo?.value).toBe('150000');
  }, 120000);

  it('il sito fatto da noi, già online, conta anche se il titolare non l’ha scritto', async () => {
    const R = (await monta('components/seller/RiquadroDodiciVoci.tsx')).default as Riquadro;
    g.__DATI_QUERY__ = (o: { queryKey?: unknown[] }) =>
      chiave(o).includes('preventivo-agenzia')
        ? { attivo: { fascia: 'base', stato: 'active', rinnovoIl: null } }
        : chiave(o).includes('lavoro-consegnato')
          ? { lavoro: null, ordine: { sito: { stato: 'pronto', bozza: null, indirizzo: 'https://www.mycity-marketplace.com/sito/pane-ffb27af9' } } }
          : chiave(o).includes('canali') ? {} : undefined;
    const s = accendi(R, { haVenduto: false });
    await aspetta(() => /su 12/.test(testoVisibile(s.radice)), 4000);
    const punti = s.radice.querySelector('[data-testid="dodici-voci-punti"]')?.textContent;
    const t = testoVisibile(s.radice);
    s.smonta();
    expect(punti).toBe('2');
    expect(t).toMatch(/Il sito che abbiamo fatto per te è online/);
  }, 120000);

  it('senza la tabella dei numeri il modulo non c’è, e se le fondamenta non si leggono le voci restano come senza', async () => {
    const R = (await monta('components/seller/RiquadroDodiciVoci.tsx')).default as Riquadro;
    g.__DATI_QUERY__ = (o: { queryKey?: unknown[] }) =>
      chiave(o).includes('preventivo-agenzia') ? { attivo: null } : chiave(o).includes('canali') ? {} : undefined;
    g.__ESITO_QUERY__ = (o: { queryKey?: unknown[] }) => (chiave(o).includes('dodici-voci') ? { isError: true } : {});
    const s = accendi(R, { haVenduto: true });
    await aspetta(() => /su 12/.test(testoVisibile(s.radice)), 4000);
    const punti = s.radice.querySelector('[data-testid="dodici-voci-punti"]')?.textContent;
    const modulo = s.radice.querySelector('[data-testid="numeri-del-negozio"]');
    const t = testoVisibile(s.radice);
    s.smonta();
    expect(punti).toBe('2');
    expect(modulo).toBeNull();
    // Collaudo del 4/12, sera: il numero scendeva senza una parola.
    expect(t).toMatch(/il conto può essere più basso del vero/);
    expect(t).not.toMatch(/qui sotto/);
  }, 120000);

  it('con la tabella dei numeri ma senza la riga del negozio: invita a scrivere «qui sotto», e il modulo c’è', async () => {
    const R = (await monta('components/seller/RiquadroDodiciVoci.tsx')).default as Riquadro;
    const vuote = { incassoAnnuoEuro: null, lineaMbps: null, personeCheLavorano: null, venditeOnlineAnnoCents: 0, collaboratoriAttivi: 0, gestionaleConCassa: false, schedaDallaFotoUsata: false };
    g.__DATI_QUERY__ = (o: { queryKey?: unknown[] }) =>
      chiave(o).includes('preventivo-agenzia')
        ? { attivo: null }
        : chiave(o).includes('dodici-voci')
          ? { numeriDisponibili: true, dichiarati: { incassoAnnuoEuro: null, lineaMbps: null, personeCheLavorano: null }, fondamenta: vuote }
          : chiave(o).includes('canali') ? {} : undefined;
    const s = accendi(R, { haVenduto: true });
    await aspetta(() => /su 12/.test(testoVisibile(s.radice)), 4000);
    const t = testoVisibile(s.radice);
    const modulo = s.radice.querySelector('[data-testid="numeri-del-negozio"]');
    const nome = modulo?.getAttribute('aria-labelledby');
    const titolo = nome ? s.radice.querySelector(`#${nome}`)?.textContent : null;
    s.smonta();
    expect(modulo).not.toBeNull();
    expect(t).toMatch(/Scrivi qui sotto quanto incassi in un anno, IVA compresa/);
    expect(titolo, 'il modulo ha un nome che il lettore di schermo legge').toBe('I tuoi numeri');
    expect(t).not.toMatch(/il conto può essere più basso del vero/);
  }, 120000);
});
