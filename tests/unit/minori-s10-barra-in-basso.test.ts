import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * S10 (5/11/2026, scheda 368) — la barra in basso non porta nel pacchetto di
 * ogni pagina il codice dell'assistenza: lo scarica solo quando la si apre.
 */
describe('l\'assistenza si scarica solo quando serve (368)', () => {
  it('niente import statico di SupportChatModal, e si monta solo se aperta', () => {
    const src = readFileSync('components/MobileTabBar.tsx', 'utf8');
    expect(src).not.toMatch(/^import SupportChatModal from/m);
    expect(src).toMatch(/dynamic\(\(\) => import\('\.\/SupportChatModal'\), \{ ssr: false \}\)/);
    expect(src).toMatch(/\{isBuyer && supportOpen && \(/);
  });
});

describe('dopo l\'accesso «Negozi» resta al suo posto (1024)', () => {
  it('ospite e cliente hanno le stesse quattro porte prima dell\'account', async () => {
    const { schedeInFondo } = await import('@/lib/ui/schede-in-fondo');
    const t = (k: string) => k;
    const base = { isSeller: false, isRider: false, isAdmin: false, sellerShopping: false };
    const ospite = schedeInFondo({ ...base, isAuthenticated: false } as never, t).map((s) => s.href);
    const cliente = schedeInFondo({ ...base, isAuthenticated: true } as never, t).map((s) => s.href);
    expect(cliente.slice(0, 4)).toEqual(ospite.slice(0, 4));
    expect(cliente).toContain('/stores');
    expect(cliente[4]).toBe('/profile');
  });
  it('1/12: un agente attivo ha «Agente» nel menu principale, al posto di «Cerca»; gli altri no', async () => {
    // Nicola: «mettere dentro l'account di chi ha aperto il link del venditore una nuova pagina dentro il menù principale».
    const { schedeInFondo } = await import('@/lib/ui/schede-in-fondo');
    const t = (k: string) => k;
    const base = { isSeller: false, isRider: false, isAdmin: false, sellerShopping: false, isAuthenticated: true };
    const agente = schedeInFondo({ ...base, isAgente: true }, t);
    expect(agente.map((s) => s.href)).toEqual(['/', '/agente', '/stores', '/cart', '/profile']);
    expect(agente[1].label).toBe('agent');
    expect(schedeInFondo({ ...base, isAgente: false }, t).map((s) => s.href)).not.toContain('/agente');
    // L'admin ha il suo menu anche se per sbaglio arrivasse «agente».
    expect(schedeInFondo({ ...base, isAdmin: true, isAgente: true }, t).map((s) => s.href)).not.toContain('/agente');
  });
  it('«I miei ordini» resta raggiungibile dal foglio «Io»', () => {
    expect(readFileSync('lib/account-menu.ts', 'utf8')).toMatch(/href: '\/orders'/);
  });
});
