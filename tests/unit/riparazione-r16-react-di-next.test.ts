/**
 * R16-004 — «Le prove unitarie montano i componenti con React 18.3.1, ma il sito gira con il React 19.2
 * di Next».
 *
 * Il sito (App Router di Next 15) usa il React che Next porta con sé (next/dist/compiled/react). Le prove
 * prendevano quello di package.json, 18.3.1. vitest.config.ts manda le prove sul React di Next per le due
 * strade da cui arriva: il codice che legge vite (l'alias) e le librerie che carica Node (il gancio dato con
 * execArgv). Queste prove guardano tutte e due le strade, e che una libreria vera (le icone) e un elemento
 * montati insieme usino un React solo.
 */
import { describe, it, expect } from 'vitest';
import { createElement, version as versioneReact } from 'react';
import { version as versioneReactDom } from 'react-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRequire } from 'node:module';
import { Check } from 'lucide-react';

const richiedi = createRequire(import.meta.url);
const VERSIONE_DEL_SITO = (richiedi('next/dist/compiled/react') as { version: string }).version;

describe('R16-004 · le prove usano il React con cui gira il sito', () => {
  it('il React di Next è un 19', () => {
    expect(VERSIONE_DEL_SITO).toMatch(/^19\./);
  });

  it('react e react-dom importati dalle prove sono quelli di Next', () => {
    expect(versioneReact).toBe(VERSIONE_DEL_SITO);
    expect(versioneReactDom).toBe(VERSIONE_DEL_SITO);
  });

  it('anche con require, come fanno le librerie caricate da Node, react e react-dom sono quelli di Next', () => {
    expect((richiedi('react') as { version: string }).version).toBe(VERSIONE_DEL_SITO);
    expect((richiedi('react-dom') as { version: string }).version).toBe(VERSIONE_DEL_SITO);
  });

  it('un’icona di lucide-react dentro un elemento si disegna con un React solo', () => {
    const html = renderToStaticMarkup(createElement('p', null, 'ok ', createElement(Check, { 'aria-hidden': true })));
    expect(html).toContain('<svg');
    expect(html).toContain('ok');
  });
});
