/**
 * R09-003 — Il titolo della pagina del profilo del negozio diceva «Profilo negozio» mentre la voce
 * del menu del negozio in verifica (e i link del pannello) dicono «Dati del negozio». Ora il titolo
 * della pagina è lo stesso nome della voce.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const pagina = readFileSync('app/seller/profile/page.tsx', 'utf8');
const guscio = readFileSync('components/seller/SellerShell.tsx', 'utf8');

describe('R09-003 · titolo della pagina e voce del menu dicono lo stesso nome', () => {
  it('il titolo della pagina è quello della voce del menu in verifica', () => {
    const voce = /href: '\/seller\/profile', icon: Store, label: '([^']+)'/.exec(guscio)?.[1];
    expect(voce, 'controprova: la voce del menu in verifica c\'è').toBeTruthy();
    const titolo = /<h1[^>]*>([^<]+)<\/h1>/.exec(pagina)?.[1];
    expect(titolo).toBe(voce);
    expect(pagina).not.toContain('>Profilo negozio<');
  });
});
