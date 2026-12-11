// Il freno dei subagenti: l'hook di .claude/settings.json si prova eseguendo il comando vero, con cartelle
// temporanee e uno stdin finto. Con ad-mycity trovata decide il freno vero; senza, blocca solo le sessioni di
// riparazione (riga `ruolo-freno` nel primo messaggio utente), le altre passano come prima.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..');
const impostazioni = JSON.parse(readFileSync(join(ROOT, '.claude', 'settings.json'), 'utf8'));
const hook = impostazioni.hooks.PreToolUse.find((h: { matcher: string }) => h.matcher === 'Agent|Task|Workflow');
const COMANDO: string = hook.hooks[0].command;

let base = '';
let sito = '';
let n = 0;

function trascrizione(contenuto: unknown): string {
  const f = join(base, `trascrizione-${n++}.jsonl`);
  const righe = [
    JSON.stringify({ type: 'system', subtype: 'init' }),
    JSON.stringify({ type: 'user', message: { role: 'user', content: contenuto } }),
    JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: 'ok' } }),
  ];
  writeFileSync(f, righe.join('\n') + '\n');
  return f;
}

function lancia(opzioni: { transcript?: string; env?: Record<string, string>; cwd?: string }) {
  const env = { PATH: process.env.PATH ?? '', HOME: base, NODE_ENV: 'test' } as NodeJS.ProcessEnv;
  Object.assign(env, { CLAUDE_PROJECT_DIR: sito }, opzioni.env ?? {});
  const stdin = JSON.stringify({ session_id: 'sess-1', tool_name: 'Agent', tool_input: {}, transcript_path: opzioni.transcript });
  const r = spawnSync('sh', ['-c', COMANDO], { cwd: opzioni.cwd ?? sito, env, input: stdin, encoding: 'utf8' });
  return { uscita: r.status, out: r.stdout ?? '', err: r.stderr ?? '' };
}

// Una cartella di lavoro senza ad-mycity ne accanto ne sopra.
function senzaAd(): string {
  const d = join(base, 'niente', 'lavoro');
  mkdirSync(d, { recursive: true });
  return d;
}

function mettiAdMycityFinto(codice: number, testo: string): void {
  const d = join(base, 'ad-mycity', 'cervello', 'riparazione');
  mkdirSync(d, { recursive: true });
  writeFileSync(
    join(d, 'freno-subagenti.mjs'),
    `const s = require('node:fs').readFileSync(0, 'utf8'); process.stderr.write(${JSON.stringify(testo)} + ' stdin=' + JSON.parse(s).session_id + '\\n'); process.exitCode = ${codice};\n`.replace(
      'require(',
      'process.getBuiltinModule(',
    ),
  );
}

beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), 'freno-r13-'));
  sito = join(base, 'sito');
  mkdirSync(sito, { recursive: true });
});
afterAll(() => rmSync(base, { recursive: true, force: true }));

describe('il freno dei subagenti nel sito', () => {
  it('(a) senza ruolo-freno e senza ad-mycity passa: e il caso che fece cadere la cura precedente', () => {
    const r = lancia({ transcript: trascrizione('Ciao, aiutami con un bug') });
    expect(r.uscita).toBe(0);
  });

  it('(a2) trascrizione mancante o illeggibile, senza ad-mycity: passa', () => {
    expect(lancia({ transcript: join(base, 'non-esiste.jsonl') }).uscita).toBe(0);
    const rotta = join(base, 'rotta.jsonl');
    writeFileSync(rotta, '{non json\n\u0000\n');
    expect(lancia({ transcript: rotta }).uscita).toBe(0);
    expect(lancia({}).uscita).toBe(0);
  });

  it('(b) con ruolo-freno e senza ad-mycity blocca con uscita 2 e dice cosa fare', () => {
    const r = lancia({ transcript: trascrizione('Sei il riparatore.\nruolo-freno: riparatore-minori\nCominciamo') });
    expect(r.uscita).toBe(2);
    expect(r.err.includes('Clona ad-mycity accanto al sito')).toBe(true);
    expect(r.err.includes('riparatore-minori')).toBe(true);
  });

  it('(b2) il ruolo si legge anche quando il messaggio e una lista di blocchi di testo', () => {
    const t = trascrizione([{ type: 'text', text: 'Scheda R13' }, { type: 'text', text: 'ruolo-freno: riparatore-minori' }]);
    expect(lancia({ transcript: t }).uscita).toBe(2);
  });

  it('(b3) la riga ruolo-freno in un messaggio dopo il primo non conta', () => {
    const f = join(base, 'secondo.jsonl');
    writeFileSync(
      f,
      [
        JSON.stringify({ type: 'user', message: { role: 'user', content: 'ciao' } }),
        JSON.stringify({ type: 'user', message: { role: 'user', content: 'ruolo-freno: riparatore-minori' } }),
      ].join('\n'),
    );
    expect(lancia({ transcript: f }).uscita).toBe(0);
  });

  it('(c) con ad-mycity accanto decide il freno vero, con e senza ruolo-freno, con lo stdin intatto', () => {
    mettiAdMycityFinto(2, 'FRENO-FINTO-BLOCCA');
    const senza = lancia({ transcript: trascrizione('Ciao') });
    expect(senza.uscita).toBe(2);
    expect(senza.err.includes('FRENO-FINTO-BLOCCA stdin=sess-1')).toBe(true);
    const con = lancia({ transcript: trascrizione('ruolo-freno: riparatore-minori') });
    expect(con.uscita).toBe(2);
    expect(con.err.includes('FRENO-FINTO-BLOCCA')).toBe(true);
    mettiAdMycityFinto(0, 'FRENO-FINTO-PASSA');
    const passa = lancia({ transcript: trascrizione('ruolo-freno: riparatore-minori') });
    expect(passa.uscita).toBe(0);
    expect(passa.err.includes('FRENO-FINTO-PASSA')).toBe(true);
  });

  it('(d) ad-mycity si trova da CLAUDE_PROJECT_DIR anche se la cartella corrente e un\'altra', () => {
    mettiAdMycityFinto(2, 'FRENO-FINTO-DA-PROGETTO');
    const altrove = mkdtempSync(join(tmpdir(), 'freno-r13-altrove-'));
    try {
      const r = lancia({ transcript: trascrizione('Ciao'), cwd: altrove });
      expect(r.uscita).toBe(2);
      expect(r.err.includes('FRENO-FINTO-DA-PROGETTO')).toBe(true);
    } finally {
      rmSync(altrove, { recursive: true, force: true });
    }
  });

  it('(e) AD_MYCITY_DIR ha la precedenza', () => {
    mettiAdMycityFinto(2, 'FRENO-DEL-PROGETTO');
    const altra = join(base, 'altra-ad');
    mkdirSync(join(altra, 'cervello', 'riparazione'), { recursive: true });
    writeFileSync(join(altra, 'cervello', 'riparazione', 'freno-subagenti.mjs'), `process.stderr.write('FRENO-DA-VARIABILE\\n'); process.exitCode = 2;\n`);
    const r = lancia({ transcript: trascrizione('Ciao'), env: { AD_MYCITY_DIR: altra } });
    expect(r.err.includes('FRENO-DA-VARIABILE')).toBe(true);
  });

  it('(f) ad-mycity raggiunta per un collegamento simbolico: il freno vero, che confronta argv[1] non risolto con il proprio percorso fisico (import.meta.url), lavora lo stesso', () => {
    const reale = join(base, 'reale');
    mkdirSync(join(reale, 'ad-mycity', 'cervello', 'riparazione'), { recursive: true });
    mkdirSync(join(reale, 'mycity'), { recursive: true });
    // Come freno-subagenti.mjs:147: agisce solo se resolve(argv[1]) coincide con import.meta.url (gia fisico).
    writeFileSync(
      join(reale, 'ad-mycity', 'cervello', 'riparazione', 'freno-subagenti.mjs'),
      `import { resolve } from 'node:path';\nimport { fileURLToPath } from 'node:url';\nif (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) { process.stderr.write('FRENO-VERO-AGISCE\\n'); process.exitCode = 2; }\n`,
    );
    const link = join(base, 'collegamento');
    symlinkSync(reale, link);
    const r = lancia({
      transcript: trascrizione('ruolo-freno: riparatore-minori'),
      env: { CLAUDE_PROJECT_DIR: join(link, 'mycity'), AD_MYCITY_DIR: '' },
      cwd: join(reale, 'mycity'),
    });
    expect(r.err.includes('FRENO-VERO-AGISCE')).toBe(true);
    expect(r.uscita).toBe(2);
    const viaVariabile = lancia({ transcript: trascrizione('Ciao'), env: { AD_MYCITY_DIR: join(link, 'ad-mycity') }, cwd: base });
    expect(viaVariabile.uscita).toBe(2);
  });

  it('(g) un primo messaggio vuoto o di soli spazi non conta, come nel freno vero: vale il primo messaggio con testo', () => {
    const f = join(base, 'vuoto.jsonl');
    writeFileSync(
      f,
      [
        JSON.stringify({ type: 'user', message: { role: 'user', content: '   ' } }),
        JSON.stringify({ type: 'user', message: { role: 'user', content: 'ruolo-freno: riparatore-minori' } }),
      ].join('\n'),
    );
    expect(lancia({ transcript: f, env: { CLAUDE_PROJECT_DIR: join(base, 'niente', 'sito') }, cwd: senzaAd() }).uscita).toBe(2);
  });

  it('(h) legge solo l\'inizio della trascrizione: una trascrizione enorme non fa cadere il controllo', () => {
    const f = join(base, 'enorme.jsonl');
    const prima = JSON.stringify({ type: 'user', message: { role: 'user', content: 'ruolo-freno: riparatore-minori' } });
    writeFileSync(f, prima + '\n' + 'x'.repeat(3 * 1024 * 1024) + '\n');
    expect(lancia({ transcript: f, env: { CLAUDE_PROJECT_DIR: join(base, 'niente', 'sito') }, cwd: senzaAd() }).uscita).toBe(2);
  });

  it('il resto di settings.json non cambia: i permessi e le negazioni restano', () => {
    expect(impostazioni.permissions.deny).toContain('mcp__Supabase');
    expect(impostazioni.permissions.allow.length).toBeGreaterThanOrEqual(4);
  });
});
