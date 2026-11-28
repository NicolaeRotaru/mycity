import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { decidiAccessoArea } from '@/lib/auth/decisione-portiere';
import { PAGINA_FATTORINI } from '@/lib/fattorini-di-persona';

/**
 * 28/11/2026 (onda3, cucitura B) — COLL-R07-009: ANCHE IL FATTORINO SOSPESO O NON ACCETTATO SA PERCHÉ.
 *
 * Il portiere sa solo se un fattorino è approvato o no: chi è stato sospeso e chi non è stato
 * accettato finiscono, come chi aspetta, su /fattorini. La pagina parlava solo dell'account mai
 * attivato («ti attiviamo noi, non c'è niente da rifare»): a un fattorino sospeso diceva una cosa
 * falsa. Ora c'è una frase anche per lui, con la strada (scrivere dalla stessa email).
 */

const testo = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&apos;/g, '\'').replace(/\s+/g, ' ');

describe('onda3 cucitura COLL-R07-009 · /fattorini parla anche al sospeso e al non accettato', () => {
  it('il portiere manda su /fattorini ogni fattorino non approvato (sospeso, rifiutato, in attesa)', () => {
    for (const pathname of ['/rider', '/rider/onboarding', '/rider/profile']) {
      expect(decidiAccessoArea({ role: 'rider', approved: false, allowed: ['rider'], pathname })).toEqual({
        azione: 'rimanda',
        verso: PAGINA_FATTORINI,
      });
    }
  });

  it('la pagina dice al sospeso e al non accettato perché resta fuori e cosa fare', async () => {
    const { default: Pagina } = await import('@/app/fattorini/page');
    const t = testo(renderToStaticMarkup(createElement(Pagina)));
    expect(t).toMatch(/account è stato sospeso/);
    expect(t).toMatch(/non è stato accettato/);
    expect(t).toMatch(/scrivici dalla stessa email e ti diciamo perché/);
    // La frase per chi aspetta resta.
    expect(t).toContain('L\'area dei fattorini si apre quando ti attiviamo noi');
  });
});
