/**
 * @vitest-environment jsdom
 */
/**
 * 2/12/2026 — IL PRIMO «ACCEDI» DICEVA «COMPLETA IL CONTROLLO ANTI-BOT», IL SECONDO FACEVA ENTRARE.
 *
 * Nicola, 2/12 14:52, dal telefono, con la foto: avviso rosso «Completa il controllo anti-bot» e, sotto,
 * il riquadro di Cloudflare che diceva già «Operazione completata!». Il browser scrive email e password da
 * solo, e si preme «Accedi» prima che il riquadro abbia dato il gettone (ci mette qualche secondo).
 *
 * Qui il riquadro è finto ma la pagina è vera: il gettone arriva DOPO il tocco, come sul telefono. Sul
 * codice di prima la prima prova era rossa: nessuna richiesta partiva e usciva l'avviso. Adesso il pulsante
 * dice «Controllo anti-robot…» e l'accesso parte da solo col gettone appena arriva.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { act, type ComponentType } from 'react';
import { monta, testoVisibile } from './aiuti/monta-componente';
import { accendi } from './aiuti/schermo';
import { ANTI_ROBOT_IN_RITARDO } from '@/lib/auth/errori-anti-robot';
import { creaGettoneInArrivo } from '@/lib/auth/gettone-in-arrivo';

const avvisi = vi.hoisted(() => ({ errori: [] as string[] }));
vi.mock('sonner', async (originale) => {
  const vero = await originale<typeof import('sonner')>();
  const toast = Object.assign((...a: Parameters<typeof vero.toast>) => vero.toast(...a), vero.toast, {
    error: (m: unknown) => {
      avvisi.errori.push(String(m));
      return 0;
    },
  });
  return { ...vero, toast };
});

type Pagina = ComponentType<Record<string, unknown>>;
const g = globalThis as unknown as Record<string, unknown>;
const w = window as unknown as Record<string, unknown>;

let Accesso: Pagina;
const chiavePrima = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
beforeAll(async () => {
  // La chiave pubblica di prova di Cloudflare: niente di vero.
  process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = '1x00000000000000000000AA';
  Accesso = (await monta('app/sign-in/page.tsx')).default as Pagina;
}, 120000);
afterAll(() => {
  if (chiavePrima === undefined) delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  else process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = chiavePrima;
});

const montate: Array<{ smonta: () => void }> = [];
afterEach(() => {
  while (montate.length) montate.pop()!.smonta();
  for (const k of ['__QUERY_FINTA__', '__AUTH_FINTA__', '__NAVIGAZIONI__', '__PERCORSO_FINTO__']) delete g[k];
  avvisi.errori = [];
  delete w.__turnstileLoaded;
  delete w.turnstile;
  vi.unstubAllGlobals();
});

async function aspettaChe(vero: () => boolean, ms = 3000) {
  const fine = Date.now() + ms;
  while (Date.now() < fine) {
    if (vero()) return;
    await act(async () => {
      await new Promise((r) => setTimeout(r, 15));
    });
  }
}
function scrivi(campo: HTMLInputElement, valore: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
  void act(() => {
    setter.call(campo, valore);
    campo.dispatchEvent(new window.Event('input', { bubbles: true }));
  });
}

/** Il riquadro di Cloudflare finto: si disegna, e i suoi richiami li suona la prova quando vuole. */
function riquadroFinto() {
  const richiami: { opzioni: Record<string, (...a: unknown[]) => void> | null } = { opzioni: null };
  w.__turnstileLoaded = true;
  w.turnstile = {
    render: (_el: HTMLElement, opzioni: Record<string, (...a: unknown[]) => void>) => {
      richiami.opzioni = opzioni;
      return 'riquadro-1';
    },
    remove: () => undefined,
    reset: () => undefined,
  };
  return richiami;
}

/** La rotta di accesso: risponde «credenziali sbagliate» e si tiene i corpi ricevuti. */
function rottaDiAccesso() {
  const corpi: Array<Record<string, unknown>> = [];
  vi.stubGlobal('fetch', async (dove: unknown, init?: RequestInit) => {
    if (String(dove).includes('/api/auth/signin')) corpi.push(JSON.parse(String(init?.body ?? '{}')));
    return {
      ok: false,
      status: 400,
      headers: new Headers(),
      json: async () => ({ ok: false, error: { code: 'INVALID_CREDENTIALS', message: 'Invalid login credentials' } }),
    };
  });
  return corpi;
}

async function apriEPremi() {
  window.history.replaceState(null, '', '/sign-in');
  g.__QUERY_FINTA__ = '';
  g.__PERCORSO_FINTO__ = '/sign-in';
  g.__NAVIGAZIONI__ = [];
  g.__AUTH_FINTA__ = {};
  const s = accendi(Accesso);
  montate.push(s);
  await aspettaChe(() => !!s.radice.querySelector('#signin-email'));
  scrivi(s.radice.querySelector<HTMLInputElement>('#signin-email')!, 'nicola@esempio.it');
  scrivi(s.radice.querySelector<HTMLInputElement>('#signin-password')!, 'una-password-qualsiasi');
  void act(() => {
    s.radice.querySelector('form')!.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  });
  return s;
}
const pulsante = (radice: HTMLElement) => radice.querySelector<HTMLButtonElement>('form button[type="submit"]')!;

describe('il primo «Accedi» aspetta il gettone invece di dare errore', () => {
  it('IL CASO DI NICOLA — premuto prima del gettone: niente avviso, «Controllo anti-robot…», e l’accesso parte col gettone appena arriva', async () => {
    const riquadro = riquadroFinto();
    const corpi = rottaDiAccesso();
    const s = await apriEPremi();
    await aspettaChe(() => testoVisibile(pulsante(s.radice)).includes('anti-robot'), 1000);

    expect(riquadro.opzioni, 'il riquadro anti-robot non si è disegnato: la prova non guarda niente').toBeTruthy();
    expect(avvisi.errori.join(' | '), 'al primo tocco è uscito un avviso d’errore').toBe('');
    expect(corpi, 'senza gettone la richiesta è partita lo stesso').toHaveLength(0);
    expect(testoVisibile(pulsante(s.radice))).toContain('Controllo anti-robot');
    expect(pulsante(s.radice).disabled, 'durante l’attesa «Accedi» si può ripremere').toBe(true);

    // Il riquadro finisce: «Operazione completata!».
    await act(async () => { riquadro.opzioni!.callback('gettone-arrivato-dopo'); });
    await aspettaChe(() => corpi.length > 0);
    expect(corpi, 'arrivato il gettone, l’accesso non è partito da solo').toHaveLength(1);
    expect(corpi[0]).toMatchObject({ email: 'nicola@esempio.it', captchaToken: 'gettone-arrivato-dopo' });
    expect(avvisi.errori.some((m) => /anti-?bot|anti-robot/i.test(m)), 'è uscito un avviso sul controllo anti-robot').toBe(false);
  }, 30000);

  it('il gettone già arrivato si usa subito, senza attesa', async () => {
    const riquadro = riquadroFinto();
    const corpi = rottaDiAccesso();
    window.history.replaceState(null, '', '/sign-in');
    g.__QUERY_FINTA__ = '';
    g.__PERCORSO_FINTO__ = '/sign-in';
    g.__AUTH_FINTA__ = {};
    const s = accendi(Accesso);
    montate.push(s);
    await aspettaChe(() => !!riquadro.opzioni);
    await act(async () => { riquadro.opzioni!.callback('gettone-pronto'); });
    scrivi(s.radice.querySelector<HTMLInputElement>('#signin-email')!, 'nicola@esempio.it');
    scrivi(s.radice.querySelector<HTMLInputElement>('#signin-password')!, 'una-password-qualsiasi');
    void act(() => {
      s.radice.querySelector('form')!.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    });
    await aspettaChe(() => corpi.length > 0, 1000);
    expect(corpi[0]).toMatchObject({ captchaToken: 'gettone-pronto' });
  }, 30000);

  it('se il riquadro chiede un tocco, l’attesa finisce subito e la pagina dice di toccarlo', async () => {
    const riquadro = riquadroFinto();
    const corpi = rottaDiAccesso();
    const s = await apriEPremi();
    await aspettaChe(() => testoVisibile(pulsante(s.radice)).includes('anti-robot'), 1000);
    await act(async () => { riquadro.opzioni!['before-interactive-callback'](); });
    await aspettaChe(() => avvisi.errori.length > 0, 1000);
    expect(avvisi.errori.at(-1)).toBe(ANTI_ROBOT_IN_RITARDO);
    expect(corpi).toHaveLength(0);
    expect(testoVisibile(pulsante(s.radice))).toContain('Accedi');
  }, 30000);
});

/** Collaudo del 2/12: tre casi che la prima versione sbagliava. */
describe('i casi trovati dal collaudo', () => {
  it('«Password dimenticata?» e «Accedi» non spendono lo stesso gettone: un invio alla volta', async () => {
    const riquadro = riquadroFinto();
    const chiamate: Array<{ dove: string; gettone: unknown }> = [];
    vi.stubGlobal('fetch', async (dove: unknown, init?: RequestInit) => {
      chiamate.push({ dove: String(dove), gettone: JSON.parse(String(init?.body ?? '{}')).captchaToken });
      return new Promise(() => {}); // la richiesta resta in volo
    });
    const s = await apriEPremi(); // «Accedi» prima del gettone: aspetta
    await aspettaChe(() => testoVisibile(pulsante(s.radice)).includes('anti-robot'), 1000);
    const dimenticata = [...s.radice.querySelectorAll('button')].find((b) => /Password dimenticata/.test(b.textContent ?? ''))!;
    expect(dimenticata.disabled, 'durante l’accesso «Password dimenticata?» si può premere').toBe(true);
    await act(async () => { dimenticata.click(); });
    await act(async () => { riquadro.opzioni!.callback('UNO-SOLO'); });
    await aspettaChe(() => chiamate.length > 0);
    await aspettaChe(() => false, 200);
    expect(chiamate.filter((c) => c.gettone === 'UNO-SOLO'), 'lo stesso gettone è partito due volte').toHaveLength(1);
  }, 30000);

  it('cambiata pagina durante l’attesa, l’avviso non compare sulla pagina dopo', async () => {
    riquadroFinto();
    rottaDiAccesso();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const s = await apriEPremi();
      await aspettaChe(() => testoVisibile(pulsante(s.radice)).includes('anti-robot'), 1000);
      montate.splice(montate.indexOf(s), 1);
      s.smonta(); // «Registrati»: la pagina di accesso se ne va
      await act(async () => { await vi.advanceTimersByTimeAsync(16_000); });
      expect(avvisi.errori, 'quindici secondi dopo, l’avviso dell’accesso esce su un’altra pagina').toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  }, 30000);

  it('il riquadro che si rompe durante l’attesa dice «ricarica», non «toccalo»', async () => {
    const riquadro = riquadroFinto();
    const corpi = rottaDiAccesso();
    const s = await apriEPremi();
    await aspettaChe(() => testoVisibile(pulsante(s.radice)).includes('anti-robot'), 1000);
    await act(async () => { riquadro.opzioni!['error-callback'](); });
    await aspettaChe(() => avvisi.errori.length > 0, 1000);
    expect(avvisi.errori.at(-1)).toMatch(/non si è caricato: ricarica la pagina/);
    expect(avvisi.errori.at(-1)).not.toBe(ANTI_ROBOT_IN_RITARDO);
    expect(corpi).toHaveLength(0);
  }, 30000);
});

describe('l’attesa del gettone, da sola', () => {
  it('chi aspetta riceve il gettone quando arriva; dopo il tempo massimo riceve vuoto', async () => {
    vi.useFakeTimers();
    try {
      const a = creaGettoneInArrivo();
      const primo = a.attendi(1000);
      a.arrivato('g1');
      await expect(primo).resolves.toBe('g1');
      await expect(a.attendi(1000), 'il gettone arrivato prima non si dà subito').resolves.toBe('g1');
      a.tolto();
      const scade = a.attendi(1000);
      await vi.advanceTimersByTimeAsync(1001);
      await expect(scade).resolves.toBe('');
      a.smetti();
      await expect(a.attendi(1000), 'dopo «smetti» si aspetta lo stesso').resolves.toBe('');
      a.arrivato('g2');
      await expect(a.attendi(1000)).resolves.toBe('g2');
      a.tolto();
      a.smetti('rotto');
      expect(a.rotto()).toBe(true);
      a.tolto();
      const chiusa = a.attendi(1000);
      a.chiudi();
      await expect(chiusa, 'chiusa la pagina, chi aspetta resta appeso').resolves.toBe('');
      expect(a.chiusa()).toBe(true);
      expect(vi.getTimerCount(), 'chiusa la pagina, il timer resta acceso').toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
