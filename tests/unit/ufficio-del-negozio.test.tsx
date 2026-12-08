/**
 * @vitest-environment jsdom
 */
/**
 * 08/12/2026 — L'UFFICIO DEL NEGOZIO (lib/seller/ufficio.ts, app/seller/ufficio).
 *
 * Nicola: «l'ufficio dei dipendenti come quello di MyCity, anche dentro la pagina del venditore, con ogni dipendente
 * a sua disposizione». Qui si prova che:
 *  · ogni dipendente «al lavoro» porta a una pagina che esiste davvero, e mai a una funzione spenta al lancio;
 *  · chi «lo facciamo noi» e chi è «in arrivo» si chiama su WhatsApp col messaggio pronto (nome del negozio e ruolo);
 *    senza numero il bottone porta ai Contatti, mai nel vuoto;
 *  · al negoziante non si parla di tecnologia (CONTESTO_BUSINESS §2.1) e niente viene dalla lista del «non costruire»;
 *  · la pagina mostra tutte le stanze, il conto giusto e il menu del negozio approvato porta all'ufficio.
 * Prima del 08/12 queste prove sono rosse: la pagina, l'elenco e la voce del menu non c'erano.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

vi.mock('next/link', async () => {
  const { createElement: ce } = await import('react');
  return { default: ({ href, children, prefetch: _p, ...r }: Record<string, unknown>) => ce('a', { href: String(href), ...r }, children as never) };
});
vi.mock('@/components/hooks/useProfile', () => ({
  useProfile: () => ({
    profile: { id: 's-1', role: 'seller', store_name: 'Pane Quotidiano', is_approved: true, email: 'p@p.it' },
    userEmail: 'p@p.it', isAuthenticated: true, isSeller: true,
  }),
}));

import {
  DIPENDENTI, PERCORSO_UFFICIO, STANZE, alLavoro, chiamaIlDipendente, dipendentiDellaStanza, inArrivo,
  messaggioAlDipendente, siChiama,
} from '@/lib/seller/ufficio';
import { servizioDaSlug } from '@/lib/agenzia/preventivo';
import UfficioDelNegozio from '@/components/seller/UfficioDelNegozio';

const RADICE = process.cwd();
const NUMERO = '+39 333 123 4567';

/** La pagina che risponde a un indirizzo del pannello, cercata fra le cartelle di app/. */
function paginaEsiste(href: string): boolean {
  const servizio = href.match(/^\/seller\/servizi\/([^/]+)$/);
  if (servizio) return !!servizioDaSlug(servizio[1]) && existsSync(join(RADICE, 'app/seller/servizi/[servizio]/page.tsx'));
  return existsSync(join(RADICE, 'app', href, 'page.tsx'));
}

const accesi: Root[] = [];
async function monta(props: Record<string, unknown>) {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  const radice = document.createElement('div');
  document.body.appendChild(radice);
  const root = createRoot(radice);
  accesi.push(root);
  await act(async () => { root.render(createElement(UfficioDelNegozio as never, props as never)); });
  return radice;
}
afterEach(() => { for (const r of accesi.splice(0)) act(() => r.unmount()); document.body.innerHTML = ''; });

describe('l’elenco dei dipendenti', () => {
  it('ogni id è unico e ogni stanza ha almeno un dipendente al lavoro', () => {
    const ids = DIPENDENTI.map((d) => d.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const s of STANZE) expect(dipendentiDellaStanza(s.id).some((d) => d.stato === 'al_lavoro'), s.titolo).toBe(true);
    expect(DIPENDENTI.every((d) => STANZE.some((s) => s.id === d.stanza))).toBe(true);
  });

  it('ogni dipendente al lavoro porta a una pagina che esiste, mai a una funzione spenta al lancio', () => {
    const spente = ['/seller/products/ai-batch', '/seller/promote'];
    for (const d of alLavoro()) {
      expect(paginaEsiste(d.pagina), `${d.ruolo} → ${d.pagina}`).toBe(true);
      expect(spente, d.ruolo).not.toContain(d.pagina);
      if (d.come === 'lo_facciamo_noi') expect(d.richiesta, d.ruolo).toBeTruthy();
    }
    expect(paginaEsiste(PERCORSO_UFFICIO)).toBe(true);
  });

  it('in arrivo e «lo facciamo noi» si chiamano su WhatsApp col nome del negozio e il ruolo; senza numero, i Contatti', () => {
    const chiamati = DIPENDENTI.filter(siChiama);
    expect(chiamati.length).toBe(inArrivo().length + alLavoro().filter((d) => d.come === 'lo_facciamo_noi').length);
    for (const d of chiamati) {
      const c = chiamaIlDipendente(NUMERO, d, 'Pane Quotidiano');
      expect(c.esterno).toBe(true);
      expect(c.href.startsWith('https://wa.me/393331234567?text=')).toBe(true);
      const testo = decodeURIComponent(c.href.split('?text=')[1]);
      expect(testo).toContain('Pane Quotidiano');
      expect(testo).toContain(d.ruolo);
      expect(chiamaIlDipendente('', d, 'Pane Quotidiano')).toEqual({ href: '/contact', esterno: false });
    }
  });

  it('senza nome del negozio il messaggio porta l’email; il nome di ripiego non si spaccia per nome', () => {
    const d = inArrivo()[0];
    expect(messaggioAlDipendente(d, 'La tua attività', 'pane@esempio.it')).toContain('pane@esempio.it');
    expect(messaggioAlDipendente(d, 'La tua attività', 'pane@esempio.it')).not.toContain('La tua attività');
    expect(messaggioAlDipendente(d, null, 'non-una-email')).toMatch(/^Ciao: /);
  });

  it('al negoziante non si parla di tecnologia, e niente viene dalla lista del «non costruire»', () => {
    const testi = [...STANZE.flatMap((s) => [s.titolo, s.perche]), ...DIPENDENTI.flatMap((d) => [d.ruolo, d.cosaFa, d.tiRisparmia])].join('\n');
    // «AI» in maiuscolo, perché «ai clienti» è italiano.
    expect(testi).not.toMatch(/\bAI\b/);
    expect(testi).not.toMatch(/intelligenza artificiale|tecnologi|digitalizz/i);
    expect(testi).not.toMatch(/\busato\b|second.?hand|live shopping|in diretta|moneta|prezzo dinamico|passa davanti/i);
    // Dal 7/12/2026 entrano solo i negozi di alimentari (registro-fatti, `negozi.ingresso`): niente scrivanie per altri mestieri.
    expect(testi).not.toMatch(/parrucchier|estetist|barbier|appuntament/i);
    // Un numero di ore o di euro risparmiati senza una misura vera non si scrive.
    expect(DIPENDENTI.map((d) => d.tiRisparmia).join('\n')).not.toMatch(/\d/);
  });
});

describe('la pagina', () => {
  it('mostra tutte le stanze, il conto giusto, «Apri» per chi lo apri tu e WhatsApp per gli altri', async () => {
    const radice = await monta({ numeroWhatsApp: NUMERO });
    for (const s of STANZE) expect(radice.querySelector(`#stanza-${s.id}`)?.textContent).toBe(s.titolo);
    expect(radice.querySelector('[data-testid="ufficio-conto"]')?.textContent)
      .toBe(`${alLavoro().length} al lavoro per te · ${inArrivo().length} in arrivo`);
    for (const d of DIPENDENTI) {
      const scheda = radice.querySelector(`[data-testid="dipendente-${d.id}"]`);
      expect(scheda, d.id).not.toBeNull();
      const link = [...scheda!.querySelectorAll('a')].map((a) => a.getAttribute('href') ?? '');
      if (siChiama(d)) expect(link.some((h) => h.startsWith('https://wa.me/') && decodeURIComponent(h).includes('Pane Quotidiano')), d.id).toBe(true);
      else expect(link.some((h) => h.startsWith('https://wa.me/')), d.id).toBe(false);
      if (d.stato === 'al_lavoro') expect(link, d.id).toContain(d.pagina);
      else expect(link.filter((h) => !h.startsWith('https://wa.me/')), d.id).toEqual([]);
    }
  });

  it('il menu del negozio approvato porta all’ufficio', () => {
    const shell = readFileSync(join(RADICE, 'components/seller/SellerShell.tsx'), 'utf8');
    const gestione = shell.slice(shell.indexOf("{ group: 'Gestione'"), shell.indexOf("{ group: 'Servizi'"));
    expect(gestione).toContain("{ href: PERCORSO_UFFICIO, icon: Briefcase, label: 'Il tuo ufficio' }");
  });
});

describe('chi non vede lo schermo', () => {
  it('ogni bottone dice a quale dipendente si riferisce', async () => {
    const radice = await monta({ numeroWhatsApp: NUMERO });
    for (const d of DIPENDENTI) {
      const link = [...radice.querySelectorAll(`[data-testid="dipendente-${d.id}"] a`)];
      expect(link.length, d.id).toBeGreaterThan(0);
      for (const a of link) expect(a.getAttribute('aria-label') ?? '', d.id).toContain(d.ruolo);
    }
  });
});
