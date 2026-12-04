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
  it('Pane Quotidiano ha venduto e non ha abbonamento: vede 1 su 12, e che con un abbonamento può arrivare a 4', async () => {
    const R = (await monta('components/seller/RiquadroDodiciVoci.tsx')).default as Riquadro;
    g.__DATI_QUERY__ = (o: { queryKey?: unknown[] }) =>
      chiave(o).includes('preventivo-agenzia') ? { attivo: null } : chiave(o).includes('canali') ? {} : undefined;
    const s = accendi(R, { haVenduto: true });
    await aspetta(() => /su 12/.test(testoVisibile(s.radice)), 4000);
    const t = testoVisibile(s.radice);
    const punti = s.radice.querySelector('[data-testid="dodici-voci-punti"]')?.textContent;
    const link = s.radice.querySelector('a[href="/seller/abbonamento"]');
    s.smonta();
    expect(punti).toBe('1');
    expect(t).toMatch(/Con un abbonamento puoi guadagnarne 3\s*e arrivare a 4\s*su 12/);
    expect(link, 'manca il passo verso gli abbonamenti').not.toBeNull();
    expect(t).toMatch(/non un certificato/);
  }, 120000);

  it('col Base pagato e sito e Instagram scritti: 4 su 12, livello base, nessun invito a pagare', async () => {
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
    expect(punti).toBe('4');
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
    expect(punti).toBe('1');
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
    expect(punti).toBe('2');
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
});
