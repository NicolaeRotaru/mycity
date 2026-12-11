import { defineConfig } from 'vitest/config';
import path from 'node:path';

/**
 * Vitest config — unit test fast-path.
 *
 * Esperti:
 * - Senior Test Engineer: "Unit test = puri, isolati, niente DB / network.
 *   Per testare API/integrazione usa Playwright (vedi tests/e2e/)."
 */

// 5/12/2026 (R16-004) — LE PROVE MONTANO I COMPONENTI COL REACT DEL SITO.
// Il sito (App Router di Next 15) gira col React che Next porta dentro di sé
// (next/dist/compiled/react e react-dom, 19.2), non con quello di package.json (18.3.1):
// le prove usavano il secondo, quindi un componente poteva passare qui e rompersi online.
// I moduli arrivano da due strade, e servono tutte e due:
//  - il codice del sito e delle prove lo legge vite: lo sposta l'alias in fondo
//    (vale anche per react/jsx-runtime, react-dom/client, react-dom/server…);
//  - le librerie (lucide-react, next/link, sonner…) le carica Node da solo: le sposta il
//    gancio qui sotto (module.registerHooks, da Node 22.15), dato con execArgv a ogni
//    processo delle prove prima di qualunque altro modulo; vale per import e require.
// Con una strada sola le icone nascono col React 18 dentro un albero del React 19 e la
// prova cade («A React Element from an older version of React was rendered»).
// Il gancio è qui come data: URL, non in un file a parte: la correzione sta in un file
// solo, e la prova rimessa la può togliere tutta insieme.
const REACT_DI_NEXT = path.resolve(__dirname, 'node_modules/next/dist/compiled');
const GANCIO_REACT_DI_NEXT = `
import { registerHooks, createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
const daNext = createRequire(${JSON.stringify(`${REACT_DI_NEXT}/`)});
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (/^react(-dom)?(\\/|$)/.test(specifier)) {
      return { url: pathToFileURL(daNext.resolve('./' + specifier)).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
`;

export default defineConfig({
  // Le prove devono saper leggere il JSX dei componenti. tsconfig.json tiene
  // "jsx": "preserve" perché serve a Next.js, e vite lo erediterebbe: allora
  // qualunque prova che tocca un .tsx si ferma prima di partire. Qui diciamo
  // a vite 8 (che trasforma il codice con oxc) di tradurre il JSX da solo.
  oxc: { jsx: { runtime: 'automatic' } },
  test: {
    include: ['tests/unit/**/*.test.ts', 'tests/unit/**/*.test.tsx'],
    exclude: ['tests/e2e/**', 'tests/sql/**', 'node_modules/**'],
    environment: 'node',
    globals: false,
    // 17/11/2026 (R30-021) — 15 s, non 5. Il primo caso di un file che monta un componente
    // paga la prima compilazione di react, react-dom e delle icone: sotto carico (la suite
    // intera, ~1600 file in parallelo) passava i 5 s e cadeva a caso, in un file diverso
    // ogni volta. Un caso davvero bloccato si ferma lo stesso, dopo 15 s.
    // 11/12/2026 (R10-010) — 30 s, non 15. Le prove che leggono tutto il progetto ci stavano
    // per poco: quella delle chiavi della cache (le-chiavi-della-cache-si-usano-tutte) da sola
    // impiega 3-5 s, ma con due lotti insieme (699 file, 4 processori, carico 17) ne ha
    // impiegati 16,1 ed e' caduta senza nessun difetto. Un rosso per lentezza insegna a
    // rilanciare invece di leggere. 30 s e' il tetto che riparazione-r30-il-primo-caso-ha-tempo
    // tiene: un caso davvero bloccato si ferma comunque. Non arriva alle prove che si danno un
    // tempo loro (per esempio { timeout: 30_000 } su un describe): quelle lo cambiano da sole.
    testTimeout: 30000,
    // Vale per OGNI prova unitaria: niente rete, e le variabili d'ambiente tornano
    // come le ha trovate. Il perché sta in testa al file.
    setupFiles: ['tests/unit/_setup.ts'],
    execArgv: [`--import=data:text/javascript,${encodeURIComponent(GANCIO_REACT_DI_NEXT)}`],
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname),
      react: path.join(REACT_DI_NEXT, 'react'),
      'react-dom': path.join(REACT_DI_NEXT, 'react-dom'),
    },
  },
});
