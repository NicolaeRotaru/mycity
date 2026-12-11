/**
 * Il testo ricco della vetrina sta nell'HTML che parte dal server (lo leggono Google e chi non ha
 * JavaScript), ed è già pulito: lo script e i link non https non arrivano mai.
 */
import { describe, it, expect, vi } from 'vitest';
import { createElement } from 'react';
import { renderToPipeableStream } from 'react-dom/server';
import { Writable } from 'node:stream';
// `next/dynamic` nelle pagine dell'app è quello di `app-dynamic` (React.lazy + Suspense): è quello
// che il pacchetto di Next mette al suo posto, e che qui va richiamato a mano.
vi.mock('next/dynamic', async () => {
  const m = (await import('next/dist/shared/lib/app-dynamic')) as { default: unknown };
  return { default: m.default };
});

import SectionRenderer from '@/components/store-sections/SectionRenderer';

const ctx = { storeId: 's1', accent: '#C0492C', store: { store_name: 'Pane Quotidiano' }, reviews: [] } as never;

async function htmlDelServer(body: string, heading = 'La nostra storia') {
  const sezioni = [{ id: 't1', type: 'richText', enabled: true, config: { heading, body } }];
  const parti: string[] = [];
  const uscita = new Writable({ write(c, _e, cb) { parti.push(c.toString()); cb(); } });
  // Come il server vero: si aspetta che tutto sia pronto, poi si prende l'HTML intero.
  await new Promise<void>((ok, ko) => {
    const flusso = renderToPipeableStream(createElement(SectionRenderer, { sections: sezioni as never, ctx }), {
      onAllReady() { flusso.pipe(uscita); uscita.on('finish', ok); },
      onShellError: ko,
      // Un blocco con `ssr: false` «rinuncia» al server: Next lo lascia al client e l'HTML parte senza.
      onError: (e) => { if (!String((e as Error)?.message).includes('Bail out to client-side rendering')) ko(e); },
    });
  });
  return parti.join('');
}

describe('il testo ricco della vetrina nell\'HTML iniziale', () => {
  it('titolo e corpo ci sono già nell\'HTML del server', async () => {
    const html = await htmlDelServer('<p>Dal <strong>1962</strong> facciamo il pane.</p>');
    expect(html).toContain('La nostra storia');
    expect(html).toContain('<strong>1962</strong>');
    expect(html).toContain('facciamo il pane');
  });

  it('l\'HTML che parte dal server è già pulito: niente script, niente handler, niente link non https', async () => {
    const html = await htmlDelServer(
      '<p onclick="rubo()">ciao</p><script>alert(1)</script><img src=x onerror="rubo()">' +
        '<a href="javascript:rubo()">uno</a><a href="https://esempio.it/x">due</a>',
    );
    expect(html).toContain('ciao');
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/onclick|onerror/i);
    expect(html).not.toMatch(/javascript:/i);
    expect(html).not.toMatch(/<img/i);
    expect(html).toContain('href="https://esempio.it/x"');
    expect(html).toContain('rel="noopener noreferrer nofollow"');
  });
});
