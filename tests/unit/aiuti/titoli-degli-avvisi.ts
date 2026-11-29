import { readFileSync } from 'node:fs';
import ts from 'typescript';

/**
 * Onda 3, cucitura C — I titoli di avvisi, campanelle ed email scritti in un file, letti con l'albero
 * di TypeScript: `title:`, `titolo:`, `subject:`, `oggetto:` (anche come variabili), il primo
 * argomento di `notifyAdmins(`, i rami delle scelte `a ? 'x' : 'y'` e la testa dei modelli.
 * È la stessa lettura della guardia onda3-cucitura-r06-010-nessun-avviso-comincia-con-una-faccina.
 */

export const FACCINA_IN_TESTA = /^\s*[\p{Extended_Pictographic}✀-➿️]/u;

const NOMI_DEI_TITOLI = new Set(['title', 'titolo', 'subject', 'oggetto']);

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

/** I titoli del file, con la riga: [testo, riga]. */
export function titoliDelFile(file: string): Array<[string, number]> {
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
  return fuori;
}

/** Tutte le stringhe del file che cominciano con una faccina (anche fuori dai titoli): [testo, riga]. */
export function stringheConFaccinaInTesta(file: string): Array<[string, number]> {
  const testo = readFileSync(file, 'utf8');
  const fonte = ts.createSourceFile(file, testo, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const fuori: Array<[string, number]> = [];
  const visita = (n: ts.Node) => {
    if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && FACCINA_IN_TESTA.test(n.text)) {
      fuori.push([n.text, fonte.getLineAndCharacterOfPosition(n.getStart(fonte)).line + 1]);
    }
    if (ts.isTemplateExpression(n) && FACCINA_IN_TESTA.test(n.head.text)) {
      fuori.push([n.head.text, fonte.getLineAndCharacterOfPosition(n.getStart(fonte)).line + 1]);
    }
    ts.forEachChild(n, visita);
  };
  visita(fonte);
  return fuori;
}
