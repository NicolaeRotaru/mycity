// @vitest-environment jsdom
// @ts-nocheck — i dati finti della scheda non portano i tipi.
import { afterEach, expect, test } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import Scheda from '@/components/agenti/Scheda';
import { primaScheda } from '@/lib/agenti/scheda';

/**
 * R10-008 — nella scheda dell'agente i link delle fonti in fondo («Fonti e avvisi») non controllavano che
 * l'indirizzo fosse https: un `javascript:` o `data:` finiva in un `href`. Ora solo https è un link.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const letto = { nome: 'La Dolce Dispensa', indirizzo: 'Via Roma 1, 29121 Piacenza', lat: 45.05, lon: 9.69, idLuogo: null, link: 'https://www.google.com/maps/place/Dolce/@45.05,9.69,17z' };
const aperti = [];
afterEach(() => { for (const { root, radice } of aperti.splice(0)) { act(() => root.unmount()); radice.remove(); } });

test('nelle fonti in fondo solo gli indirizzi https sono link', () => {
  const s = primaScheda({ letto, osm: null, misura: null, citta: 'Piacenza', data: '2026-11-26 18:00' });
  s.fonti = [
    { titolo: 'Fonte sicura', url: 'https://www.esempio.it/pagina' },
    { titolo: 'Fonte js', url: 'javascript:alert(1)' },
    { titolo: 'Fonte data', url: 'data:text/html,<b>x</b>' },
    { titolo: 'Fonte http', url: 'http://www.esempio.it/vecchia' },
    { titolo: 'Fonte rotta', url: 'non un indirizzo' },
  ];
  const radice = document.createElement('div');
  document.body.appendChild(radice);
  const root = createRoot(radice);
  act(() => root.render(<Scheda s={s} />));
  aperti.push({ root, radice });
  act(() => (radice.querySelector('nav[aria-label="Parti della scheda"] button[data-pagina="dati"]') as HTMLElement).click());
  const sezione = [...radice.querySelectorAll('section')].find((x) => x.querySelector('h2')?.textContent === 'Fonti e avvisi');
  expect(sezione).toBeTruthy();
  const href = [...sezione.querySelectorAll('a')].map((a) => a.getAttribute('href'));
  expect(href).toEqual(['https://www.esempio.it/pagina']);
  for (const t of ['Fonte js', 'Fonte data', 'Fonte http', 'Fonte rotta']) expect(sezione.textContent).toContain(t);
});

test('nella tabella dei dati una fonte http o javascript non è un link', () => {
  const s = primaScheda({ letto, osm: null, misura: null, citta: 'Piacenza', data: '2026-11-26 18:00' });
  s.campi = [
    { voce: 'A', valore: 'a', stato: 'confermato', fonte: 'https://www.esempio.it/a' },
    { voce: 'B', valore: 'b', stato: 'confermato', fonte: 'javascript:alert(1)' },
    { voce: 'C', valore: 'c', stato: 'confermato', fonte: 'http://www.esempio.it/c' },
  ];
  const radice = document.createElement('div');
  document.body.appendChild(radice);
  const root = createRoot(radice);
  act(() => root.render(<Scheda s={s} />));
  aperti.push({ root, radice });
  act(() => (radice.querySelector('nav[aria-label="Parti della scheda"] button[data-pagina="dati"]') as HTMLElement).click());
  const href = [...radice.querySelectorAll('table a')].map((a) => a.getAttribute('href'));
  expect(href).toEqual(['https://www.esempio.it/a']);
});

test('nella tabella dei dati una fonte non https si legge come testo, e «nessuna fonte» resta solo se manca', () => {
  const s = primaScheda({ letto, osm: null, misura: null, citta: 'Piacenza', data: '2026-11-26 18:00' });
  s.campi = [
    { voce: 'A', valore: 'a', stato: 'confermato', fonte: 'http://www.esempio.it/c' },
    { voce: 'B', valore: 'b', stato: 'confermato', fonte: null },
  ];
  const radice = document.createElement('div');
  document.body.appendChild(radice);
  const root = createRoot(radice);
  act(() => root.render(<Scheda s={s} />));
  aperti.push({ root, radice });
  act(() => (radice.querySelector('nav[aria-label="Parti della scheda"] button[data-pagina="dati"]') as HTMLElement).click());
  const righe = [...radice.querySelectorAll('table tr')].filter((r) => /^(A|B)/.test(r.querySelector('td')?.textContent ?? ''));
  expect(righe).toHaveLength(2);
  expect(righe[0].querySelector('a')).toBeNull();
  expect(righe[0].textContent).toContain('http://www.esempio.it/c');
  expect(righe[0].textContent).not.toContain('nessuna fonte');
  expect(righe[1].textContent).toContain('nessuna fonte');
});
