/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { act, type ComponentType } from 'react';
import { monta, testoVisibile } from './aiuti/monta-componente';
import { accendi } from './aiuti/schermo';

/**
 * R02-009 — CHI SCEGLIE «RIDER» NELL'ISCRIZIONE E POI PREME GOOGLE DIVENTA CLIENTE.
 *
 * Il pulsante Google (AuthAlternatives) chiama signInWithOAuth, che non porta il ruolo scelto: il
 * profilo nasce 'buyer' e la candidatura da fattorino si perde. La pagina di iscrizione conosce il
 * ruolo scelto (dal link `?role=rider` o dalla mattonella «Rider»): con Rider scelto non mostra
 * Google e dice che con Google si crea un account cliente, così il fattorino passa da email e
 * password (handle_new_user lo crea rider in attesa). Anche i due rimandi a Google del riquadro
 * anti-robot rotto, con Rider scelto, non consigliano Google. Con Acquirente tutto resta com'è.
 *
 * Qui si monta la pagina VERA e si guarda quello che vede la persona.
 *
 * 28/11/2026 (onda3 R07-008, R07-009) — IL FATTORINO NON SI ISCRIVE PIÙ DAL SITO. Con la decisione 1
 * del 26/10 il reclutamento pubblico è chiuso: la mattonella «Rider» non c'è più, e chi arriva da un
 * vecchio link ?role=rider legge che i fattorini li cerchiamo di persona, col link alla pagina dei
 * fattorini. Il difetto di R02-009 (la candidatura da fattorino persa passando da Google) non può più
 * succedere: dal modulo non nasce nessun fattorino. Le prove con «Rider» scelto sono diventate le prove
 * che «Rider» non si sceglie più; le controprove sul cliente restano com'erano.
 */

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
type G = Record<string, unknown> & {
  __QUERY_FINTA__?: string;
  __AUTH_FINTA__?: Record<string, (...a: unknown[]) => unknown>;
  __NAVIGAZIONI__?: Array<{ tipo: string; dove: string }>;
};
const g = globalThis as unknown as G;
const w = window as unknown as Record<string, unknown>;

const RIGA_FATTORINO = 'Con Google si crea un account cliente: per candidarti come fattorino usa email e password.';

let Registrazione: Pagina;
const chiavePrima = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
beforeAll(async () => {
  // La chiave pubblica di prova di Cloudflare (sempre «passa»): niente di vero.
  process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = '1x00000000000000000000AA';
  Registrazione = (await monta('app/sign-up/page.tsx')).default as Pagina;
}, 120000);
afterAll(() => {
  if (chiavePrima === undefined) delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  else process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = chiavePrima;
});

const montate: Array<{ smonta: () => void }> = [];
afterEach(() => {
  while (montate.length) montate.pop()!.smonta();
  delete g.__QUERY_FINTA__;
  delete g.__AUTH_FINTA__;
  delete g.__NAVIGAZIONI__;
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
/** Il riquadro anti-robot: `rotto` = il riquadro non si apre (il componente vero chiama onError). */
function antiRobot(rotto: boolean) {
  w.__turnstileLoaded = true;
  w.turnstile = {
    render: () => {
      if (rotto) throw new Error('riquadro rotto');
      return 'riquadro-1';
    },
    remove: () => undefined,
    reset: () => undefined,
  };
}

async function apri(percorso: string, opzioni: { antiRobotRotto?: boolean } = {}) {
  antiRobot(Boolean(opzioni.antiRobotRotto));
  const [path, query = ''] = percorso.split('?');
  window.history.replaceState(null, '', percorso);
  g.__QUERY_FINTA__ = query;
  (globalThis as Record<string, unknown>).__PERCORSO_FINTO__ = path;
  const s = accendi(Registrazione);
  montate.push(s);
  await aspettaChe(() => testoVisibile(s.radice).includes('Crea il tuo account'));
  expect(testoVisibile(s.radice), 'la pagina di iscrizione non si è montata: la prova non guarda niente').toContain(
    'Crea il tuo account',
  );
  return s;
}

function pulsanteGoogle(radice: HTMLElement): HTMLButtonElement | undefined {
  return [...radice.querySelectorAll<HTMLButtonElement>('button')].find((b) => /Google/.test(b.textContent ?? ''));
}
function mattonella(radice: HTMLElement, titolo: string): HTMLButtonElement {
  const b = [...radice.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')].find((x) =>
    (x.textContent ?? '').includes(titolo),
  );
  if (!b) throw new Error(`manca la mattonella «${titolo}»`);
  return b;
}

describe('R02-009 · con «Rider» scelto l’iscrizione non offre Google, che creerebbe un cliente', () => {
  it('onda3 R07-008 — dal vecchio link /sign-up?role=rider: niente mattonella «Rider», la frase «di persona» e il link alla pagina dei fattorini', async () => {
    const s = await apri('/sign-up?role=rider');
    const titoli = [...s.radice.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')].map((b) => b.textContent ?? '');
    expect(titoli.some((t) => /Rider/.test(t)), 'la mattonella «Rider» è ancora lì').toBe(false);
    expect(mattonella(s.radice, 'Acquirente').getAttribute('aria-pressed'), 'dal vecchio link il ruolo resta cliente').toBe('true');
    expect(testoVisibile(s.radice)).toContain('Per ora i fattorini li cerchiamo di persona');
    const link = [...s.radice.querySelectorAll<HTMLAnchorElement>('a')].find((a) => /leggi come fare/.test(a.textContent ?? ''));
    expect(link?.getAttribute('href')).toBe('/fattorini');
    expect(testoVisibile(s.radice)).not.toContain(RIGA_FATTORINO);
  });

  it('col ruolo cliente (dal link o predefinito) il pulsante Google c’è, e la riga no', async () => {
    for (const percorso of ['/sign-up?role=buyer', '/sign-up']) {
      const s = await apri(percorso);
      expect(mattonella(s.radice, 'Acquirente').getAttribute('aria-pressed')).toBe('true');
      expect(pulsanteGoogle(s.radice), `${percorso}: il pulsante Google è sparito anche per il cliente`).toBeDefined();
      expect(testoVisibile(s.radice)).not.toContain(RIGA_FATTORINO);
      montate.pop()!.smonta();
    }
  });

  it('onda3 R07-008 — le mattonelle sono due, «Acquirente» e «Venditore»: «Rider» non si sceglie più', async () => {
    const s = await apri('/sign-up');
    const titoli = [...s.radice.querySelectorAll<HTMLButtonElement>('fieldset button[aria-pressed]')].map((b) => (b.textContent ?? '').trim());
    expect(titoli).toHaveLength(2);
    expect(titoli.some((t) => t.startsWith('Acquirente'))).toBe(true);
    expect(titoli.some((t) => t.startsWith('Venditore'))).toBe(true);
    expect(testoVisibile(s.radice), 'senza il vecchio link la frase sui fattorini non serve').not.toContain('li cerchiamo di persona');
  });

  it('controprova: col riquadro rotto e Acquirente scelto la riga consiglia ancora Google, come prima', async () => {
    const s = await apri('/sign-up?role=buyer', { antiRobotRotto: true });
    await aspettaChe(() => testoVisibile(s.radice).includes('non si è aperto'));
    const riquadro = s.radice.querySelector<HTMLElement>('p[role="alert"]');
    expect(riquadro).not.toBeNull();
    expect(testoVisibile(riquadro)).toMatch(/registrati con Google qui sotto/);
  }, 30000);
});
