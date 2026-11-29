/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, afterEach } from 'vitest';
import { monta } from './aiuti/monta-componente';
import { accendi, attendi, premi } from './aiuti/schermo';

/**
 * 29/11/2026 — L'ACCOUNT DELL'ADMIN È UN MENU, COME QUELLO DEL NEGOZIO (components/admin/MenuAccountAdmin.tsx).
 *
 * Nicola, guardando la barra laterale dell'admin: «guarda in basso a sinistra dove c'è Assistenza MyCity e tutte
 * le voci sotto, fallo diventare un menu come quello del venditore». Prima erano sette righe sempre aperte.
 *  · in fondo alla barra resta una riga sola: le iniziali, il nome e «Admin»;
 *  · a menu chiuso le voci (Torna al sito, Esci, Aggiungi un altro account…) non ci sono;
 *  · un clic apre il menu con notifiche, profilo, cambio account, modalità notturna, sito e uscita;
 *  · Esc lo richiude.
 */

const globali = globalThis as Record<string, unknown>;
afterEach(() => {
  document.body.innerHTML = '';
  for (const k of ['__DATI_QUERY__', '__PROFILO__', '__UTENTE__', '__PERCORSO_FINTO__']) globali[k] = undefined;
});

function preparaAssistenza() {
  globali.__UTENTE__ = { id: 'admin-1', email: 'assistenza@test.it' };
  globali.__PROFILO__ = { isAuthenticated: true, isAdmin: true, userEmail: 'assistenza@test.it', profile: { id: 'admin-1', full_name: 'Assistenza MyCity', email: 'assistenza@test.it', role: 'admin' } };
  globali.__PERCORSO_FINTO__ = '/admin';
  globali.__DATI_QUERY__ = (o: { queryKey: readonly unknown[] }) => {
    const k = JSON.stringify(o.queryKey);
    if (k.includes('notifications')) return 0;
    return undefined;
  };
}

const piede = () => document.querySelector('aside')!.lastElementChild as HTMLElement;
const testi = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ');

describe('il menu dell’account dell’admin', () => {
  it('chiuso è una riga sola, e un clic apre tutte le voci', async () => {
    preparaAssistenza();
    const mod = await monta('components/admin/AdminSidebar.tsx');
    const s = accendi(mod.default as never, {});
    await attendi();

    const account = piede().querySelector('button[aria-controls="menu-account-admin"]') as HTMLButtonElement | null;
    expect(account, 'in fondo alla barra non c è il pulsante del menu').toBeTruthy();
    expect(account!.getAttribute('aria-expanded')).toBe('false');
    expect(testi(account!)).toContain('Assistenza MyCity');
    expect(testi(account!)).toContain('Admin');
    // A menu chiuso le voci non ci sono: niente muro di sette righe.
    for (const voce of ['Torna al sito', 'Esci', 'Aggiungi un altro account', 'Modalità notturna']) {
      expect(testi(piede()), `«${voce}» si vede a menu chiuso`).not.toContain(voce);
    }

    account!.click();
    await attendi();
    expect(account!.getAttribute('aria-expanded')).toBe('true');
    const menu = document.getElementById('menu-account-admin');
    expect(menu, 'il menu non si apre').toBeTruthy();
    for (const voce of ['Notifiche', 'Il tuo profilo', 'Aggiungi un altro account', 'Modalità notturna', 'Torna al sito', 'Esci']) {
      expect(testi(menu!), `nel menu manca «${voce}»`).toContain(voce);
    }
    expect(menu!.querySelector('[role="switch"]'), 'la modalità notturna non è un interruttore').toBeTruthy();
    expect(testi(menu!)).toContain('assistenza@test.it');

    premi('Escape');
    await attendi();
    expect(document.getElementById('menu-account-admin'), 'Esc non chiude il menu').toBeNull();
    expect(document.activeElement, 'chiuso il menu, il fuoco non torna sul pulsante').toBe(account);

    // Un clic fuori dal menu lo chiude.
    account!.click();
    await attendi();
    expect(document.getElementById('menu-account-admin')).toBeTruthy();
    document.body.dispatchEvent(new window.Event('pointerdown', { bubbles: true }));
    await attendi();
    expect(document.getElementById('menu-account-admin'), 'un clic fuori non chiude il menu').toBeNull();
    s.smonta();
  }, 60000);

  // Collaudo del 29/11: sul telefono il menu si apre dentro il cassetto, e Esc chiudeva tutti e due.
  it('sul telefono: due menu montati insieme hanno nomi diversi, ed Esc chiude il menu ma non il cassetto', async () => {
    preparaAssistenza();
    const mod = await monta('components/admin/AdminSidebar.tsx');
    const barra = accendi(mod.default as never, {});
    const telefono = accendi(mod.AdminMobileTopbar as never, {});
    await attendi();
    (document.querySelector('header button[aria-label="Apri menu"]') as HTMLButtonElement).click();
    await attendi();
    const cassetto = () => document.querySelector('[role="dialog"][aria-label="Menu admin"]');
    expect(cassetto(), 'il cassetto non si apre').toBeTruthy();
    const account = cassetto()!.querySelector('button[aria-controls]') as HTMLButtonElement;
    const ids = [...document.querySelectorAll('button[aria-controls^="menu-account-admin"]')].map((b) => b.getAttribute('aria-controls'));
    expect(ids.length, 'mancano i due menu (barra e cassetto)').toBe(2);
    expect(new Set(ids).size, 'i due menu hanno lo stesso id').toBe(2);

    account.click();
    await attendi();
    expect(document.getElementById(account.getAttribute('aria-controls')!), 'il menu nel cassetto non si apre').toBeTruthy();
    premi('Escape');
    await attendi();
    expect(document.getElementById(account.getAttribute('aria-controls')!), 'Esc non chiude il menu').toBeNull();
    expect(cassetto(), 'Esc ha chiuso anche il cassetto').toBeTruthy();
    premi('Escape');
    await attendi();
    expect(cassetto(), 'il secondo Esc non chiude il cassetto').toBeNull();
    telefono.smonta();
    barra.smonta();
  }, 60000);
});
