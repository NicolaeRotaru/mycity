/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * IL PULSANTE «AGGIUNGI ATTIVITÀ» — 27/11/2026. L'agente preme, il sito chiede se il titolare ha detto sì,
 * e solo dopo il «Sì, aggiungi» chiama il server; poi mostra il link del preventivo da copiare.
 * «Non ancora» non chiama niente.
 * 27/11/2026 02:26 — Prima del «Sì» l'agente sceglie l'abbonamento detto dal titolare: senza scelta il «Sì»
 * resta spento, e nessuna fascia è scelta in partenza (nemmeno la consigliata).
 */
const { default: AggiungiAttivita } = await import('@/components/agenti/AggiungiAttivita');

let root: Root | null = null;
afterEach(() => { act(() => root?.unmount()); root = null; document.body.innerHTML = ''; vi.unstubAllGlobals(); });

async function monta(extra: Record<string, unknown> = {}) {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  const radice = document.createElement('div');
  document.body.appendChild(radice);
  root = createRoot(radice);
  await act(async () => { root!.render(createElement(AggiungiAttivita, { lavoro: '11111111-2222-4333-8444-555555555555', nome: 'Ora del Gusto', consigliato: 'business', ...extra })); });
  return radice;
}
const bottone = (r: HTMLElement, testo: string) => [...r.querySelectorAll('button')].find((b) => b.textContent === testo) as HTMLButtonElement;
// 2/12/2026 — Prima «Lo mettiamo su MyCity?» (sì / no), poi l'abbonamento («gratis» = nessuno), poi i servizi.
const scegli = async (r: HTMLElement, valore: string, servizio: string | null = 'sito_web', mycity: 'si' | 'no' = 'si') => {
  const suMyCity = r.querySelector(`input[type="radio"][value="${mycity}"]`) as HTMLInputElement;
  await act(async () => { suMyCity.click(); });
  const radio = r.querySelector(`input[type="radio"][value="${valore === 'gratis' ? 'nessuno' : valore}"]`) as HTMLInputElement;
  await act(async () => { radio.click(); });
  // 28/11/2026 — Insieme all'abbonamento, almeno un servizio.
  const casella = servizio ? (r.querySelector(`input[type="checkbox"][value="${servizio}"]`) as HTMLInputElement | null) : null;
  if (casella && !casella.checked) await act(async () => { casella.click(); });
};

describe('il pulsante sotto la scheda', () => {
  it('28/11: un sito trovato solo dal nome si conferma col titolare; senza conferma non parte', async () => {
    const chiamate: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, o: { body: string }) => {
      chiamate.push(o.body);
      return new Response(JSON.stringify({ ok: true, data: { nuova: true, link: null, avvisato: true, fascia: 'business', sbloccata: true, giaOnline: false } }), { status: 201 });
    }));
    const r = await monta({ sitoDaControllare: 'https://www.raquelcafe.it/' });
    await act(async () => { bottone(r, 'Aggiungi attività').click(); });
    expect(r.textContent).toContain('Il sito raquelcafe.it è il loro?');
    await scegli(r, 'business');
    await act(async () => { bottone(r, 'Sì, aggiungi').click(); });
    expect(JSON.parse(chiamate[0]).sitoConfermato).toBeUndefined();
    act(() => root?.unmount()); document.body.innerHTML = '';
    const r2 = await monta({ sitoDaControllare: 'https://www.raquelcafe.it/' });
    await act(async () => { bottone(r2, 'Aggiungi attività').click(); });
    await scegli(r2, 'business');
    await act(async () => { (r2.querySelector('input[id^="sito-"]') as HTMLInputElement).click(); });
    await act(async () => { bottone(r2, 'Sì, aggiungi').click(); });
    expect(JSON.parse(chiamate[1]).sitoConfermato).toBe('https://www.raquelcafe.it/');
  });

  it('28/11: senza un sito da controllare la domanda non compare', async () => {
    const r = await monta();
    await act(async () => { bottone(r, 'Aggiungi attività').click(); });
    expect(r.textContent).not.toContain('è il loro?');
  });

  it('2/12: i servizi sono facoltativi: senza, il «Sì» si accende e li sceglie il titolare; più servizi e la nota partono insieme', async () => {
    const chiamate: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, o: { body: string }) => {
      chiamate.push(o.body);
      return new Response(JSON.stringify({ ok: true, data: { nuova: true, link: 'https://www.mycity-marketplace.com/preventivo/abc', avvisato: true, fascia: 'business', sbloccata: true, giaOnline: false } }), { status: 201 });
    }));
    const r = await monta();
    await act(async () => { bottone(r, 'Aggiungi attività').click(); });
    // I servizi compaiono solo con un abbonamento.
    expect(r.textContent).not.toContain('Di quali servizi ha bisogno?');
    await scegli(r, 'business', null);
    expect(r.textContent).toContain('Di quali servizi ha bisogno?');
    expect(r.textContent).toContain('Gestione social e Google');
    expect(r.textContent).toContain('Analisi di mercato');
    expect([...r.querySelectorAll('input[type="checkbox"]')].map((x) => (x as HTMLInputElement).value)).toEqual(['foto_video', 'sito_web', 'social', 'analisi']);
    expect([...r.querySelectorAll('input[type="checkbox"]')].some((x) => (x as HTMLInputElement).checked)).toBe(false);
    expect(bottone(r, 'Sì, aggiungi').disabled).toBe(false);
    await act(async () => { bottone(r, 'Sì, aggiungi').click(); });
    expect(JSON.parse(chiamate[0])).toEqual({ lavoro: '11111111-2222-4333-8444-555555555555', mycity: true, fascia: 'business', servizi: [] });
    expect(r.textContent).toContain('I servizi non li hai segnati: li sceglie il titolare dal link.');
    expect(r.textContent).toContain('Il negozio va anche su MyCity');

    act(() => root?.unmount()); document.body.innerHTML = '';
    const r2 = await monta();
    await act(async () => { bottone(r2, 'Aggiungi attività').click(); });
    await scegli(r2, 'business', 'analisi');
    await scegli(r2, 'business', 'foto_video');
    const nota = r2.querySelector('textarea') as HTMLTextAreaElement;
    expect(nota.maxLength).toBe(200);
    await act(async () => {
      const imposta = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      imposta.call(nota, 'vuole far vedere la sala per le feste');
      nota.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { bottone(r2, 'Sì, aggiungi').click(); });
    expect(JSON.parse(chiamate[1])).toEqual({ lavoro: '11111111-2222-4333-8444-555555555555', mycity: true, fascia: 'business', servizi: ['analisi', 'foto_video'], nota: 'vuole far vedere la sala per le feste' });
    expect(r2.textContent).toContain('non lo può cambiare');
  });

  it('2/12: «No, solo i servizi» senza abbonamento tiene spento il «Sì» e lo dice; col Base parte, fuori da MyCity', async () => {
    const chiamate: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, o: { body: string }) => {
      chiamate.push(o.body);
      return new Response(JSON.stringify({ ok: true, data: { nuova: true, link: null, avvisato: true, fascia: 'base', mycity: false, sbloccata: true, giaOnline: false, segnato: false } }), { status: 201 });
    }));
    const r = await monta();
    await act(async () => { bottone(r, 'Aggiungi attività').click(); });
    await scegli(r, 'gratis', null, 'no');
    expect(bottone(r, 'Sì, aggiungi').disabled).toBe(true);
    expect(r.textContent).toContain('Senza MyCity serve un abbonamento');
    await act(async () => { bottone(r, 'Sì, aggiungi').click(); });
    expect(chiamate).toHaveLength(0);
    await scegli(r, 'base', 'social', 'no');
    await act(async () => { bottone(r, 'Sì, aggiungi').click(); });
    expect(JSON.parse(chiamate[0])).toEqual({ lavoro: '11111111-2222-4333-8444-555555555555', mycity: false, fascia: 'base', servizi: ['social'] });
    expect(r.textContent).toContain('Solo i servizi: il negozio non va sul marketplace.');
    // Il segno «fuori da MyCity» non scritto si legge.
    expect(r.textContent).toContain('Non sono riuscito a segnarlo fuori da MyCity');
  });

  it('chiede conferma, poi aggiunge e mostra il link del preventivo', async () => {
    const chiamate: { url: string; corpo: string }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, o: { body: string }) => {
      chiamate.push({ url, corpo: o.body });
      return new Response(JSON.stringify({ ok: true, data: { nome: 'Ora del Gusto', nuova: true, link: 'https://www.mycity-marketplace.com/preventivo/abc', avvisato: false, fascia: 'premium', sbloccata: true, giaOnline: false } }), { status: 201 });
    }));
    const r = await monta();
    await act(async () => { bottone(r, 'Aggiungi attività').click(); });
    expect(r.textContent).toContain('Il titolare di Ora del Gusto ha detto sì?');
    expect(chiamate).toHaveLength(0);
    // Nessuna fascia scelta in partenza, nemmeno la consigliata: il «Sì» è spento.
    expect(r.textContent).toContain('Che abbonamento ha scelto?');
    // 2/12/2026 — Due domande: su MyCity e l'abbonamento. R10-001: nessuna delle due ha una scelta segnata in partenza.
    expect(r.textContent).toContain('Lo mettiamo su MyCity?');
    expect([...r.querySelectorAll('input[type="radio"]')].map((x) => (x as HTMLInputElement).value)).toEqual(['si', 'no', 'nessuno', 'base', 'business', 'premium']);
    expect([...r.querySelectorAll('input[type="radio"]')].filter((x) => (x as HTMLInputElement).checked).map((x) => (x as HTMLInputElement).value)).toEqual([]);
    expect(r.textContent).toContain('consigliato');
    expect(bottone(r, 'Sì, aggiungi').disabled).toBe(true);
    await act(async () => { bottone(r, 'Sì, aggiungi').click(); });
    expect(chiamate).toHaveLength(0);
    await scegli(r, 'premium');
    expect(bottone(r, 'Sì, aggiungi').disabled).toBe(false);
    await act(async () => { bottone(r, 'Sì, aggiungi').click(); });
    expect(chiamate).toEqual([{ url: '/api/agente/aggiungi', corpo: JSON.stringify({ lavoro: '11111111-2222-4333-8444-555555555555', mycity: true, fascia: 'premium', servizi: ['sito_web'] }) }]);
    expect(r.textContent).toContain('Ora del Gusto è su MyCity');
    expect(r.textContent).toContain('sbloccata col Premium');
    expect(r.textContent).toContain('https://www.mycity-marketplace.com/preventivo/abc');
    expect(r.textContent).toContain('contanti');
    expect(r.textContent).toContain('L’avviso a Nicola non è partito');
    expect(r.textContent).not.toContain('Nicola ha ricevuto l’avviso');
    expect(bottone(r, 'Copia il link')).toBeTruthy();
  });

  it('1/12: «Solo MyCity» parte senza servizi, la schermata dice gratis e niente contanti; il segno mancato si legge', async () => {
    const chiamate: string[] = [];
    let segnato = true;
    vi.stubGlobal('fetch', vi.fn(async (_url: string, o: { body: string }) => {
      chiamate.push(o.body);
      return new Response(JSON.stringify({ ok: true, data: { nome: 'Ora del Gusto', nuova: true, link: 'https://www.mycity-marketplace.com/preventivo/abc', avvisato: true, avvisoDovuto: true, fascia: 'gratis', sbloccata: false, giaOnline: false, segnato } }), { status: 201 });
    }));
    const r = await monta();
    await act(async () => { bottone(r, 'Aggiungi attività').click(); });
    await scegli(r, 'gratis', null);
    // Niente servizi da scegliere, e il «Sì» si accende subito.
    expect(r.textContent).not.toContain('Di quali servizi ha bisogno?');
    expect(r.querySelector('input[type="checkbox"][value="sito_web"]')).toBeNull();
    expect(bottone(r, 'Sì, aggiungi').disabled).toBe(false);
    await act(async () => { bottone(r, 'Sì, aggiungi').click(); });
    expect(chiamate).toEqual([JSON.stringify({ lavoro: '11111111-2222-4333-8444-555555555555', mycity: true, fascia: null })]);
    expect(r.textContent).toContain('Entra gratis, senza servizi');
    expect(r.textContent).toContain('«Solo MyCity» già segnato');
    expect(r.textContent).not.toContain('contanti');
    expect(r.textContent).not.toContain('tocca a SDG');
    expect(r.textContent).not.toContain('sbloccata');

    // Se il segno «visibile senza abbonamento» non si scrive, l'agente lo legge.
    act(() => root?.unmount()); document.body.innerHTML = '';
    segnato = false;
    const r2 = await monta();
    await act(async () => { bottone(r2, 'Aggiungi attività').click(); });
    await scegli(r2, 'gratis', null);
    await act(async () => { bottone(r2, 'Sì, aggiungi').click(); });
    expect(r2.textContent).toContain('Non sono riuscito a segnarla come gratis');
  });

  it('«Non ancora» torna indietro senza chiamare il server; un errore si legge', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ ok: false, error: { message: 'Questa attività ha già accettato il preventivo: è già su MyCity.' } }), { status: 409 }));
    vi.stubGlobal('fetch', f);
    const r = await monta();
    await act(async () => { bottone(r, 'Aggiungi attività').click(); });
    await act(async () => { bottone(r, 'Non ancora').click(); });
    expect(f).not.toHaveBeenCalled();
    expect(bottone(r, 'Aggiungi attività')).toBeTruthy();
    await act(async () => { bottone(r, 'Aggiungi attività').click(); });
    await scegli(r, 'base');
    await act(async () => { bottone(r, 'Sì, aggiungi').click(); });
    expect(r.querySelector('[role="alert"]')?.textContent).toContain('già accettato');
  });

  it('se la pagina non si sblocca, l agente lo legge', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true, data: { nuova: true, link: null, avvisato: true, fascia: 'base', sbloccata: false, giaOnline: false } }), { status: 201 })));
    const r = await monta();
    await act(async () => { bottone(r, 'Aggiungi attività').click(); });
    await scegli(r, 'base');
    await act(async () => { bottone(r, 'Sì, aggiungi').click(); });
    expect(r.textContent).toContain('non si è sbloccata col Base');
  });

  it('su un attività che c era già, se l avviso dovuto non parte, l agente lo legge (collaudo)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true, data: { nuova: false, link: null, avvisato: false, avvisoDovuto: true, fascia: 'base', sbloccata: true, giaOnline: false } }), { status: 200 })));
    const r = await monta();
    await act(async () => { bottone(r, 'Aggiungi attività').click(); });
    await scegli(r, 'base');
    await act(async () => { bottone(r, 'Sì, aggiungi').click(); });
    expect(r.textContent).toContain('era già su MyCity');
    expect(r.textContent).toContain('L’avviso a Nicola non è partito');
  });
});
