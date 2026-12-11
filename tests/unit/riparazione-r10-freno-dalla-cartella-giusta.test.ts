/**
 * R10-001 — Il freno che limita gli aiutanti delle sessioni di riparazione e' un hook PreToolUse in
 * .claude/settings.json. Il comando era `node ../ad-mycity/...`, relativo alla cartella CORRENTE: da
 * un'altra cartella (una sessione che ha fatto `cd`, o un sito non clonato accanto ad ad-mycity) node
 * usciva 1 con «modulo non trovato», e per Claude Code un hook che esce 1 non blocca: l'agente partiva
 * lo stesso, e il freno taceva.
 *
 * Qui il comando vero, letto dal file, si ESEGUE con `sh -c` come un hook, contro un freno finto messo
 * in una cartella temporanea accanto a un «sito» finto (in CI ad-mycity non c'e'). Pretende:
 *   ① lo trova dalla cartella del progetto ($CLAUDE_PROJECT_DIR), da qualunque cartella parta, gli
 *     passa la chiamata e ne rispetta l'uscita (0 passa, 2 blocca);
 *   ② senza ad-mycity lo dice e blocca (uscita 2), invece di tacere;
 *   ③ il blocco `permissions` del file e' identico, byte per byte, a quello di prima.
 */
import { describe, it, expect, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const FILE = join(process.cwd(), '.claude/settings.json');

/** Il blocco `permissions` com'era sulla base (4234c206): questa voce non lo deve toccare. */
const PERMESSI_DELLA_BASE = `  "permissions": {
    "allow": [
      "Bash(node ../ad-mycity/cervello/riparazione-sessioni.mjs valida-referto:*)",
      "Bash(node ../ad-mycity/cervello/riparazione-sessioni.mjs guardia-ramo:*)",
      "Bash(node ../ad-mycity/cervello/prova-rimessa.mjs:*)",
      "Bash(timeout 540 node ../ad-mycity/cervello/prova-rimessa.mjs:*)"
    ],
    "deny": [
      "mcp__Supabase",
      "mcp__Vercel",
      "mcp__Stripe",
      "mcp__3c86ea8d-8cd5-4174-b668-50984ed77950",
      "mcp__8b8d3eec-114e-4750-b77f-b25f3e8aa503",
      "mcp__supabase-marketplace",
      "mcp__supabase-memoria"
    ]
  },`;

type Impostazioni = {
  permissions?: unknown;
  hooks?: { PreToolUse?: Array<{ matcher?: string; hooks?: Array<{ type?: string; command?: string }> }> };
};
const impostazioni = () => JSON.parse(readFileSync(FILE, 'utf8')) as Impostazioni;

/** Il comando dell'hook che frena Agent, Task e Workflow. */
function comandoDelFreno(): string {
  const voce = (impostazioni().hooks?.PreToolUse ?? []).find((v) => v.matcher === 'Agent|Task|Workflow');
  const comando = voce?.hooks?.find((h) => h.type === 'command')?.command;
  if (!comando) throw new Error('In .claude/settings.json non trovo l\'hook PreToolUse del freno (matcher «Agent|Task|Workflow»)');
  return comando;
}

const cartelle: string[] = [];
afterAll(() => {
  for (const c of cartelle) rmSync(c, { recursive: true, force: true });
});

/**
 * Un «sito» finto e, se chiesto, una ad-mycity finta accanto, col freno finto: annota la chiamata
 * che riceve e blocca (2) solo se la chiamata lo chiede.
 */
function scena(conAdMycity: boolean) {
  const radice = mkdtempSync(join(tmpdir(), 'r10-freno-'));
  cartelle.push(radice);
  const sito = join(radice, 'mycity');
  mkdirSync(join(sito, 'tests'), { recursive: true });
  const diario = join(radice, 'diario.txt');
  writeFileSync(diario, '');
  if (conAdMycity) {
    const dove = join(radice, 'ad-mycity', 'cervello', 'riparazione');
    mkdirSync(dove, { recursive: true });
    writeFileSync(
      join(dove, 'freno-subagenti.mjs'),
      `import { appendFileSync, readFileSync } from 'node:fs';
const testo = readFileSync(0, 'utf8');
appendFileSync(process.env.DIARIO_DEL_FRENO, testo + '\\n');
if (JSON.parse(testo).blocca) { process.stderr.write('freno finto: bloccato\\n'); process.exitCode = 2; }
`,
    );
  }
  return { radice, sito, diario };
}

function lancia(cwd: string, chiamata: Record<string, unknown>, ambiente: Record<string, string>) {
  const r = spawnSync('sh', ['-c', comandoDelFreno()], {
    cwd,
    input: JSON.stringify(chiamata),
    encoding: 'utf8',
    env: { NODE_ENV: 'test', PATH: process.env.PATH ?? '', HOME: tmpdir(), ...ambiente },
  });
  return { uscita: r.status, errore: r.stderr ?? '' };
}

const AGENTE = { session_id: 'prova-r10', tool_name: 'Agent' };

describe('R10-001 · ① il freno si trova dalla cartella del progetto, non da quella corrente', () => {
  it('lanciato da /tmp, trova il freno accanto al progetto e gli passa la chiamata', () => {
    const s = scena(true);
    const r = lancia(tmpdir(), AGENTE, { CLAUDE_PROJECT_DIR: s.sito, DIARIO_DEL_FRENO: s.diario });
    expect(r.uscita, 'da un\'altra cartella il freno non parte').toBe(0);
    expect(JSON.parse(readFileSync(s.diario, 'utf8').trim())).toEqual(AGENTE);
  });

  it('lanciato da una sottocartella del sito, lo stesso', () => {
    const s = scena(true);
    const r = lancia(join(s.sito, 'tests'), AGENTE, { CLAUDE_PROJECT_DIR: s.sito, DIARIO_DEL_FRENO: s.diario });
    expect(r.uscita, 'da una sottocartella il freno non parte').toBe(0);
    expect(readFileSync(s.diario, 'utf8')).toContain('prova-r10');
  });

  it('quando il freno blocca (2), il blocco arriva intero a Claude Code, col suo motivo', () => {
    const s = scena(true);
    const r = lancia(tmpdir(), { ...AGENTE, blocca: true }, { CLAUDE_PROJECT_DIR: s.sito, DIARIO_DEL_FRENO: s.diario });
    expect(r.uscita, 'il freno ha bloccato, ma il lancio passa').toBe(2);
    expect(r.errore.includes('freno finto: bloccato'), 'il motivo del blocco non arriva').toBe(true);
  });

  it('con AD_MYCITY_DIR il freno si cerca li\'', () => {
    const s = scena(true);
    const altrove = mkdtempSync(join(tmpdir(), 'r10-sito-altrove-'));
    cartelle.push(altrove);
    const r = lancia(tmpdir(), AGENTE, { CLAUDE_PROJECT_DIR: altrove, AD_MYCITY_DIR: join(s.radice, 'ad-mycity'), DIARIO_DEL_FRENO: s.diario });
    expect(r.uscita, 'con AD_MYCITY_DIR il freno non parte').toBe(0);
    expect(readFileSync(s.diario, 'utf8')).toContain('prova-r10');
  });
});

describe('R10-001 · ② senza ad-mycity il freno lo dice e blocca, invece di tacere', () => {
  it('senza ad-mycity accanto al progetto: uscita 2 (blocca) e un motivo che dice cosa manca', () => {
    const s = scena(false);
    for (const cwd of [s.sito, tmpdir()]) {
      const r = lancia(cwd, AGENTE, { CLAUDE_PROJECT_DIR: s.sito, DIARIO_DEL_FRENO: s.diario });
      expect(r.uscita, 'senza ad-mycity il freno si spegne in silenzio (uscita diversa da 2: per Claude Code non blocca)').toBe(2);
      expect(/freno/.test(r.errore) && /ad-mycity/.test(r.errore), 'il blocco non dice che manca il freno di ad-mycity').toBe(true);
    }
  });
});

describe('R10-001 · ③ i permessi non si toccano', () => {
  it('il blocco permissions e\' identico, byte per byte, a quello della base', () => {
    const testo = readFileSync(FILE, 'utf8');
    const inizio = testo.indexOf('  "permissions": {');
    const fine = testo.indexOf('\n  "hooks"');
    expect(inizio).toBeGreaterThan(-1);
    expect(testo.slice(inizio, fine)).toBe(PERMESSI_DELLA_BASE);
    expect(impostazioni().permissions).toEqual(JSON.parse(`{${PERMESSI_DELLA_BASE.replace(/,$/, '')}}`).permissions);
  });
});
