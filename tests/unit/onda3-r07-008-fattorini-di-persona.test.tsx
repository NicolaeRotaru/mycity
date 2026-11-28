import { describe, it, expect, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

/**
 * 28/11/2026 (onda3 R07-008, R07-009) — IL SITO NON INVITA PIÙ A DIVENTARE RIDER DAL MODULO.
 *
 * Decisione 1 del 26/10: il reclutamento pubblico è chiuso, i fattorini li cerchiamo di persona e
 * «Diventa rider» porta a un contatto. Il portiere teneva fuori il fattorino non approvato, ma il sito
 * invitava ancora a iscriversi da quattro porte, e chi lo faceva tornava alla home senza una parola,
 * senza poter caricare i documenti (la pagina era chiusa) e quindi senza poter essere approvato.
 *
 * Qui: la pagina dei fattorini esiste e dà il contatto; il riquadro dell'accesso e «Lavora con noi»
 * portano lì. La FAQ e l'iscrizione le provano per-diventare-fattorino-la-faq-manda-dove-ci-si-iscrive.test.ts
 * e riparazione-r02-iscrizione-fattorino-senza-google.test.ts (la pagina vera montata); il portiere
 * onda3-r07-009-il-fattorino-non-attivo-sa-perche.test.ts.
 */

vi.mock('@/lib/supabase/client', () => ({ supabase: { auth: {}, from: () => ({}) } }));
vi.mock('sonner', () => ({ toast: { success: () => undefined, error: () => undefined } }));

const testo = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&apos;/g, '\'').replace(/\s+/g, ' ');

describe('onda3 R07-008 · la pagina dei fattorini e le porte che ci portano', () => {
  it('la pagina dice «di persona», dà il contatto e cosa fare con l’account già creato', async () => {
    const { default: Pagina } = await import('@/app/fattorini/page');
    const html = renderToStaticMarkup(createElement(Pagina));
    const t = testo(html);
    expect(t).toContain('Per ora i fattorini li cerchiamo di persona');
    expect(t).toContain('Dal sito non ci si candida e non si caricano documenti');
    expect(t).toContain('Hai già un account da fattorino?');
    expect(html).toMatch(/href="mailto:lavora@[^"?]+\?subject=Consegnare%20con%20MyCity"/);
    expect(html).not.toContain('/sign-up?role=rider');
  });

  it('il riquadro dell’accesso non dice più «Diventa rider» e porta alla pagina dei fattorini', async () => {
    const { SellerRiderRecruit } = await import('@/components/ui/AuthShell');
    const html = renderToStaticMarkup(createElement(SellerRiderRecruit));
    expect(html).not.toContain('/sign-up?role=rider');
    expect(testo(html)).not.toMatch(/Diventa rider|Consegna e guadagna/);
    expect(html).toContain('href="/fattorini"');
    expect(html, 'il negozio si iscrive ancora dal modulo').toContain('href="/sign-up?role=seller"');
  });

  it('«Lavora con noi» porta alla stessa pagina', async () => {
    const { default: Pagina } = await import('@/app/lavora-con-noi/page');
    const html = renderToStaticMarkup(createElement(Pagina));
    expect(html).toContain('href="/fattorini"');
    expect(html).not.toContain('/sign-up?role=rider');
  });
});
