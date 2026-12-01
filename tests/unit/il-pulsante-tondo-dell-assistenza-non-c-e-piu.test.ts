/**
 * «Guarda l'icona in basso a destra sopra il menù, toglila, anche dentro il marketplace,
 * nell'account del cliente» — Nicola, 30/11/2026 00:38.
 *
 * L'icona era la cuffietta tonda dell'assistenza (components/SupportChatButton.tsx). La montava
 * app/layout.tsx per tutto il sito, e la vedeva chiunque avesse fatto l'accesso: cliente,
 * negoziante, fattorino. Sul telefono stava sopra la barra delle schede, nell'angolo dove arriva
 * il pollice destro.
 *
 * Il componente resta nel progetto, con le sue prove di posizione, perché rimetterlo costi una
 * riga. Questa prova guarda chi lo MONTA: legge ogni pagina e ogni componente del sito e diventa
 * rossa se uno di loro lo importa o lo disegna. Rimetterlo è una decisione di Nicola: in quel caso
 * si toglie questa prova insieme al ritorno del pulsante, non prima.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const RADICE = resolve(__dirname, '..', '..');
const CASA_DEL_PULSANTE = 'components/SupportChatButton.tsx';

function fileDelSito(cartella: string): string[] {
  const fuori: string[] = [];
  for (const nome of readdirSync(cartella)) {
    if (nome === 'node_modules' || nome.startsWith('.')) continue;
    const pieno = join(cartella, nome);
    if (statSync(pieno).isDirectory()) fuori.push(...fileDelSito(pieno));
    else if (/\.(tsx|ts|jsx|js)$/.test(nome)) fuori.push(pieno);
  }
  return fuori;
}

const PAGINE_E_COMPONENTI = ['app', 'components']
  .flatMap((c) => fileDelSito(join(RADICE, c)))
  .map((f) => relative(RADICE, f).split('\\').join('/'))
  .filter((f) => f !== CASA_DEL_PULSANTE);

// Qualunque strada porti al file: '@/components/SupportChatButton', './SupportChatButton',
// '../SupportChatButton', con o senza estensione, anche caricato con dynamic(() => import(...)).
const LO_IMPORTA = /(?:from|import\s*\()\s*['"][^'"]*\/SupportChatButton(?:\.tsx?)?['"]/;
const LO_DISEGNA = /<SupportChatButton\b/;

describe('la cuffietta tonda dell\'assistenza non c\'è più', () => {
  it('la prova legge davvero il sito (se no non sta misurando niente)', () => {
    expect(PAGINE_E_COMPONENTI).toContain('app/layout.tsx');
    expect(PAGINE_E_COMPONENTI).toContain('components/MobileTabBar.tsx');
    expect(PAGINE_E_COMPONENTI.length).toBeGreaterThan(100);
    // La regola sa riconoscere un import vero: se smettesse di farlo, la prova sarebbe sempre verde.
    expect("import SupportChatButton from '@/components/SupportChatButton';").toMatch(LO_IMPORTA);
    expect("const B = dynamic(() => import('./SupportChatButton'), { ssr: false });").toMatch(LO_IMPORTA);
    expect('            <SupportChatButton />').toMatch(LO_DISEGNA);
  });

  it('il layout di tutto il sito non la monta più', () => {
    const layout = readFileSync(join(RADICE, 'app/layout.tsx'), 'utf8');
    expect(layout, 'app/layout.tsx importa ancora la cuffietta').not.toMatch(LO_IMPORTA);
    expect(layout, 'app/layout.tsx disegna ancora la cuffietta').not.toMatch(LO_DISEGNA);
  });

  it('nessuna pagina né componente la rimonta da un\'altra parte', () => {
    const chiLaMonta = PAGINE_E_COMPONENTI.filter((f) => {
      const testo = readFileSync(join(RADICE, f), 'utf8');
      return LO_IMPORTA.test(testo) || LO_DISEGNA.test(testo);
    });
    expect(chiLaMonta, 'questi file rimettono la cuffietta tonda in basso a destra').toEqual([]);
  });
});
