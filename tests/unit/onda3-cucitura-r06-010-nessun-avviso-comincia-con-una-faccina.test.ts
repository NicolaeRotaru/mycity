import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';

/**
 * CUC-R06-010 — NELLA CAMPANELLA META' DEGLI AVVISI COMINCIAVA CON UNA FACCINA E META' NO.
 *
 * La regola è già scelta (migrazione 215 per le campanelle del database, R31-024 per le rotte
 * d'ordine, lib/order-status.ts per le icone): niente faccine nei titoli. L'onda 3 l'aveva applicata
 * ai lavori a orario, all'annullo e alle email; restavano le faccine nei titoli scritti da reclami,
 * fattorini, segnalazioni, buoni, sponsorizzazioni, bonifici, abbonamenti ai servizi, la veloce…
 * («⚖️ Nuovo reclamo da gestire», «🆘 SOS RIDER», «💶 Bonifico di rimborso da fare», «✓ Reclamo
 * risolto a tuo favore»), accanto a «Reclamo risolto a favore del venditore» senza.
 *
 * Qui si legge TUTTO il sito (app, lib, components) con l'albero di TypeScript: ogni testo che può
 * diventare il titolo di una campanella o di un avviso agli amministratori (`title:`, `titolo:`, il
 * primo argomento di `notifyAdmins(`, anche dentro le scelte `a ? 'x' : 'y'`), l'oggetto delle email
 * (`subject:`, `oggetto`) e il loro titolo grande (`<h1>`). Nessuno comincia con una faccina.
 *
 * I file che stanno lavorando le sessioni del giro 2 non si toccano da qui: stanno in
 * ASPETTANO_IL_GIRO2 col titolo da togliere. Quando li sistemano, si tolgono anche dall'elenco.
 */

const FACCINA_IN_TESTA = /^\s*[\p{Extended_Pictographic}✀-➿️]/u;

/** Faccine nei titoli di file del giro 2: la correzione è scritta nel referto (cosa_resta). */
const ASPETTANO_IL_GIRO2 = new Set([
  'app/api/admin/users/[id]/moderate/route.ts',
  'app/api/orders/cod/route.ts',
  'app/api/returns/[id]/avanza/route.ts',
  'app/api/returns/[id]/decide/route.ts',
  'app/api/returns/create/route.ts',
  'lib/stripe/payout.ts',
  'lib/stripe/webhook/abbonamenti.ts',
  'lib/stripe/webhook/contestazione-parziale-vinta.ts',
  'lib/stripe/webhook/dispute.ts',
  'lib/stripe/webhook/fascia-al-pagamento.ts',
  'lib/stripe/webhook/ordini.ts',
  // R13-003 ha spostato qui i rami «pagamento senza ordine» di ordini.ts: stesse faccine, stessa attesa.
  'lib/stripe/webhook/pagamento-senza-ordine.ts',
  'lib/stripe/webhook/quadratura.ts',
  'lib/stripe/webhook/rimborsi-da-fuori.ts',
  'lib/stripe/webhook/rimborsi.ts',
]);

const RADICE = process.cwd();

function sorgenti(dir: string, dentro: string[] = []): string[] {
  for (const voce of readdirSync(dir)) {
    if (voce === 'node_modules' || voce.startsWith('.')) continue;
    const percorso = join(dir, voce);
    if (statSync(percorso).isDirectory()) sorgenti(percorso, dentro);
    else if (/\.(ts|tsx)$/.test(voce) && !/\.d\.ts$/.test(voce)) dentro.push(percorso);
  }
  return dentro;
}

/** I testi in cui può finire un'espressione: le stringhe, la testa dei modelli, i rami delle scelte. */
function testiDi(e: ts.Expression): string[] {
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return [e.text];
  if (ts.isTemplateExpression(e)) return [e.head.text];
  if (ts.isParenthesizedExpression(e)) return testiDi(e.expression);
  if (ts.isConditionalExpression(e)) return [...testiDi(e.whenTrue), ...testiDi(e.whenFalse)];
  if (ts.isBinaryExpression(e) && (e.operatorToken.kind === ts.SyntaxKind.BarBarToken || e.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)) {
    return [...testiDi(e.left), ...testiDi(e.right)];
  }
  if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.PlusToken) return testiDi(e.left);
  return [];
}

const NOMI_DEI_TITOLI = new Set(['title', 'titolo', 'subject', 'oggetto']);

/** I titoli di un file: [testo, riga]. */
function titoliDelFile(file: string): Array<[string, number]> {
  const testo = readFileSync(file, 'utf8');
  const fonte = ts.createSourceFile(file, testo, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const fuori: Array<[string, number]> = [];
  const riga = (n: ts.Node) => fonte.getLineAndCharacterOfPosition(n.getStart(fonte)).line + 1;
  const visita = (n: ts.Node) => {
    if (ts.isPropertyAssignment(n) && NOMI_DEI_TITOLI.has(n.name.getText(fonte))) {
      for (const t of testiDi(n.initializer)) fuori.push([t, riga(n)]);
    }
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && NOMI_DEI_TITOLI.has(n.name.text) && n.initializer) {
      for (const t of testiDi(n.initializer)) fuori.push([t, riga(n)]);
    }
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'notifyAdmins' && n.arguments[0]) {
      for (const t of testiDi(n.arguments[0])) fuori.push([t, riga(n)]);
    }
    ts.forEachChild(n, visita);
  };
  visita(fonte);
  // Il titolo grande delle email, scritto nell'HTML.
  testo.split('\n').forEach((r, i) => {
    const grande = /<h1[^>]*>([^<]*)/.exec(r)?.[1];
    if (grande) fuori.push([grande, i + 1]);
  });
  return fuori;
}

const FILE = ['app', 'lib', 'components'].flatMap((c) => sorgenti(join(RADICE, c)));

describe('CUC-R06-010 — nessun titolo di avviso, campanella o email comincia con una faccina', () => {
  it('in tutto il sito, tranne i file del giro 2', () => {
    const colpevoli: string[] = [];
    let guardati = 0;
    for (const f of FILE) {
      const nome = relative(RADICE, f).split('\\').join('/');
      if (ASPETTANO_IL_GIRO2.has(nome)) continue;
      for (const [t, r] of titoliDelFile(f)) {
        guardati++;
        if (FACCINA_IN_TESTA.test(t)) colpevoli.push(`${nome}:${r}  «${t}»`);
      }
    }
    expect(guardati, 'la prova non trova titoli: guarderebbe il vuoto').toBeGreaterThan(300);
    expect(colpevoli, 'titoli che cominciano con una faccina').toEqual([]);
  });

  it('la prova vede i titoli dentro le scelte e il primo argomento di notifyAdmins', () => {
    const resolve = titoliDelFile(join(RADICE, 'app/api/admin/disputes/[id]/resolve/route.ts')).map(([t]) => t);
    expect(resolve).toContain('Reclamo risolto a favore del venditore');
    expect(resolve).toContain('Reclamo respinto');
    const buoni = titoliDelFile(join(RADICE, 'lib/stripe/webhook/contestazione-buoni.ts')).map(([t]) => t);
    expect(buoni).toContain('La banca chiede informazioni su un pagamento');
  });

  it('la regola riconosce le faccine che c erano', () => {
    for (const vecchio of ['⚖️ Nuovo reclamo da gestire', '🆘 SOS RIDER', '💶 Bonifico di rimborso da fare', '✓ Reclamo risolto a tuo favore', '✕ Reclamo respinto', 'ℹ️ La banca chiede informazioni', '📭 Email non partita']) {
      expect(FACCINA_IN_TESTA.test(vecchio), vecchio).toBe(true);
    }
    expect(FACCINA_IN_TESTA.test('Nuovo reclamo da gestire')).toBe(false);
  });

  it('i file in attesa del giro 2 esistono ancora (un nome sbagliato nasconderebbe un file vero)', () => {
    for (const f of ASPETTANO_IL_GIRO2) expect(existsSync(join(RADICE, f)), f).toBe(true);
  });
});
