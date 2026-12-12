/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * 6/9/2026 — PER PAGARE IL PANE BISOGNAVA PRIMA DICHIARARSI VENDITORE O RIDER.
 *
 * Il modulo di registrazione era uguale per tutti: apriva con «Come vuoi usare
 * MyCity?» e tre mattonelle — Acquirente, Venditore, Rider — e chiudeva con
 * «Registrati come acquirente». Chi ci arriva dal carrello o dalla cassa non
 * sta scegliendo un mestiere: sta finendo un ordine. Quella domanda è un passo
 * in più piantato dentro il percorso d'acquisto, ed è attrito che si paga in
 * carrelli lasciati a metà. L'informazione per toglierlo c'era già: il link
 * porta con sé `returnTo`.
 *
 * R10-006 — Prima la prova solo rileggeva il sorgente: con la riga della pagina
 * rotta («const dalCarrello = false && …») restava verde. Adesso, oltre alle
 * frasi, la pagina vera di registrazione viene MONTATA con i moduli esterni
 * finti, e si guarda cosa compare a video con `returnTo=/checkout`.
 */

const parametri = vi.hoisted(() => ({ cerca: '', registrazioni: [] as Array<Record<string, any>> }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined }),
  useSearchParams: () => new URLSearchParams(parametri.cerca),
}));
vi.mock('next/link', async () => {
  const { createElement: ce } = await import('react');
  return { default: ({ href, children, ...r }: Record<string, unknown>) => ce('a', { href: String(href), ...r }, children as never) };
});
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k }));
vi.mock('sonner', () => ({ toast: { error: () => undefined, success: () => undefined } }));
vi.mock('@/lib/supabase/client', () => ({
  supabase: { auth: { signUp: async (args: Record<string, any>) => { parametri.registrazioni.push(args); return { data: null, error: null }; }, signInWithOAuth: async () => ({ error: null }), getUser: async () => ({ data: { user: null } }) }, from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }) }) },
}));
vi.mock('@/components/Turnstile', () => ({ default: () => null }));
vi.mock('@/components/hooks/useGettoneInArrivo', () => ({ useGettoneInArrivo: () => ({ inArrivo: false }) }));
vi.mock('@/app/sign-up/azioni', () => ({ chiediPermessoDiIscrizione: async () => ({ ok: true }) }));

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let div: HTMLDivElement | null = null;
let root: Root | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  div?.remove();
  div = null;
  root = null;
});

/** La pagina vera, montata con `?returnTo=…` (e il resto della query); torna il testo e i pulsanti a video. */
async function montaLaPagina(cerca: string) {
  parametri.cerca = cerca;
  const { default: Pagina } = await import('@/app/sign-up/page');
  div = document.createElement('div');
  document.body.appendChild(div);
  root = createRoot(div);
  await act(async () => { root!.render(createElement(Pagina)); });
  for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  const testo = (div.textContent ?? '').replace(/\s+/g, ' ');
  return { testo, radio: div.querySelectorAll('input[type="radio"]').length, div };
}

/** Compila il modulo, spunta i termini, lo invia; torna il ruolo che la pagina manda davvero a signUp. */
async function inviaLaRegistrazione(cerca: string): Promise<string | undefined> {
  parametri.registrazioni.length = 0;
  const { div: radice } = await montaLaPagina(cerca);
  const scrivi = (selettore: string, valore: string) => {
    const campo = radice.querySelector(selettore) as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => { setter.call(campo, valore); campo.dispatchEvent(new Event('input', { bubbles: true })); });
  };
  scrivi('input[type="email"]', 'prova@esempio.it');
  scrivi('input[type="password"]', 'password-lunga-8');
  await act(async () => { (radice.querySelector('input[type="checkbox"]') as HTMLInputElement).click(); });
  await act(async () => { radice.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  return parametri.registrazioni[0]?.options?.data?.role;
}

const PAGINA = readFileSync(join(process.cwd(), 'app/sign-up/page.tsx'), 'utf8');

/** Ripesca dal sorgente la regola vera che decide, e la rende eseguibile. */
function regolaScrittaNelSorgente(): RegExp {
  const riga = PAGINA.match(/return (\/.*\/)\.test\(returnTo\);/);
  if (!riga) throw new Error('la riga che decide non è più in app/sign-up/page.tsx');
  const [, corpo] = riga;
  const chiusura = corpo.lastIndexOf('/');
  return new RegExp(corpo.slice(1, chiusura), corpo.slice(chiusura + 1));
}

describe('da dove arriva chi si sta registrando', () => {
  const dalCarrello = (returnTo: string) => regolaScrittaNelSorgente().test(returnTo);

  it('dal carrello e dalla cassa sta comprando', () => {
    expect(dalCarrello('/checkout')).toBe(true);
    expect(dalCarrello('/cart')).toBe(true);
    expect(dalCarrello('/checkout/success')).toBe(true);
    expect(dalCarrello('/cart?coupon=PANE')).toBe(true);
  });

  it('da tutto il resto no, e il modulo resta quello di sempre', () => {
    expect(dalCarrello('')).toBe(false);
    expect(dalCarrello('/')).toBe(false);
    expect(dalCarrello('/stores/pane-quotidiano')).toBe(false);
    expect(dalCarrello('/profile')).toBe(false);
  });

  it('un indirizzo che comincia allo stesso modo non è la cassa', () => {
    // Senza il confine dopo la parola «/checkout-guida» passerebbe per cassa, e
    // a chi legge una guida sparirebbe la scelta del ruolo.
    expect(dalCarrello('/checkout-guida')).toBe(false);
    expect(dalCarrello('/cartoleria')).toBe(false);
  });

  it('non si guarda l\'indirizzo di un altro sito', () => {
    // `returnTo` arriva da chi apre il link: deve cominciare da noi.
    expect(dalCarrello('https://esempio.it/checkout')).toBe(false);
  });
});

describe('cosa cambia a video per chi arriva dalla cassa', () => {
  it('la scelta del ruolo è appesa a quella domanda, non sempre a video', () => {
    expect(PAGINA).toContain('Come vuoi usare MyCity?');
    expect(PAGINA).toContain('{dalCarrello ? null : (');
  });

  it('il pulsante parla dell\'ordine, non del mestiere', () => {
    expect(PAGINA).toContain("Crea l\\'account e continua l\\'ordine");
  });

  it('il ruolo di partenza resta acquirente, qualunque cosa dica il link', () => {
    expect(PAGINA).toContain("const initialRole: Role = dalCarrello ? 'buyer'");
  });

  it('la regola della password resta scritta mentre si digita', () => {
    // Era `placeholder`, cioè il grigio dentro al campo che sparisce alla prima
    // lettera: la regola se ne andava proprio quando serviva.
    expect(PAGINA).toContain('hint="Almeno 8 caratteri"');
    expect(PAGINA).not.toContain('placeholder="Almeno 8 caratteri"');
  });
});

describe('R10-006 — la pagina montata: cosa vede davvero chi arriva dal carrello', () => {
  it('con returnTo=/checkout non c\'è la scelta Acquirente/Venditore e il pulsante parla dell\'ordine', async () => {
    const { testo } = await montaLaPagina('returnTo=%2Fcheckout');
    expect(testo, 'la pagina non si è disegnata').toContain("Crea l'account e continua l'ordine");
    expect(testo).not.toContain('Come vuoi usare MyCity?');
    expect(testo).not.toMatch(/Venditore/);
    expect(testo).not.toMatch(/Rider/);
  });

  it('anche da /cart?coupon=PANE la scelta del ruolo non compare', async () => {
    const { testo } = await montaLaPagina('returnTo=' + encodeURIComponent('/cart?coupon=PANE'));
    expect(testo).not.toContain('Come vuoi usare MyCity?');
    expect(testo).not.toMatch(/Venditore/);
  });

  it('chi arriva dal carrello resta acquirente anche se il link chiede role=seller', async () => {
    const { testo } = await montaLaPagina('returnTo=%2Fcheckout&role=seller');
    expect(testo).not.toContain('Come vuoi usare MyCity?');
    expect(testo).not.toMatch(/Registrati come venditore/i);
  });

  it('R10-006 — dal carrello la registrazione parte col ruolo acquirente, anche se il link chiede seller o rider', async () => {
    expect(await inviaLaRegistrazione('returnTo=%2Fcheckout')).toBe('buyer');
    expect(await inviaLaRegistrazione('returnTo=%2Fcheckout&role=seller')).toBe('buyer');
    expect(await inviaLaRegistrazione('returnTo=%2Fcart&role=rider')).toBe('buyer');
  });

  it('senza carrello il ruolo del link arriva alla registrazione (seller resta seller)', async () => {
    expect(await inviaLaRegistrazione('role=seller')).toBe('seller');
  });

  it('senza carrello il modulo resta quello di sempre: la scelta del ruolo c\'è', async () => {
    const { testo } = await montaLaPagina('');
    expect(testo).toContain('Come vuoi usare MyCity?');
    expect(testo).toContain('Acquirente');
    expect(testo).toContain('Venditore');
  });
});
