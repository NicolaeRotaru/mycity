/**
 * Onda 3 (R19-001) — LE FRASI CHE UNA PAGINA SCRIVE DA SÉ, LETTE DAL SUO SORGENTE.
 *
 * Le prove delle promesse pubbliche cercavano parole vietate («aument|allarg|…»): un sinonimo nuovo
 * passava. Per tenere fermo il testo di una pagina che non si può disegnare in una prova (dipende
 * dalla posizione del telefono, dalla rete, dalla mappa), qui si leggono dal sorgente, con il
 * compilatore TypeScript, tutte le frasi che la pagina mette a schermo da sé: il testo fra i tag,
 * i valori di testo degli attributi e le stringhe scritte dentro le espressioni. Restano fuori
 * gli import, le classi CSS, le chiavi degli oggetti, i nomi delle colonne passati al database e le
 * parole tecniche (una parola sola, minuscola, senza accenti: 'list', 'negato', 'available').
 *
 * Il risultato è un elenco ordinato e senza doppioni: la prova lo confronta con quello riletto.
 * Le parti calcolate restano scritte come nel sorgente (`${FINO_AL_CONFINE}`): la frase intorno è
 * ferma, le cifre le controllano le prove delle costanti.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

/** Metodi che ricevono nomi di tabelle, colonne o chiavi, non frasi. */
const CHIAMATE_TECNICHE = new Set([
  'from', 'select', 'eq', 'neq', 'in', 'is', 'gt', 'gte', 'lt', 'lte', 'order', 'limit', 'range', 'rpc',
  'or', 'not', 'match', 'filter', 'getItem', 'setItem', 'removeItem', 'addEventListener', 'removeEventListener',
  'useState', 'querySelector', 'getElementById', 'dynamic',
]);
/** Attributi JSX che non sono testo per chi legge. */
const ATTRIBUTI_TECNICI = new Set(['className', 'href', 'type', 'id', 'name', 'role', 'key', 'src', 'rel', 'target', 'inputMode', 'autoComplete']);

function testoDelTemplate(n: ts.TemplateExpression, sorgente: ts.SourceFile): string {
  let s = n.head.text;
  for (const span of n.templateSpans) s += `\${${span.expression.getText(sorgente)}}${span.literal.text}`;
  return s;
}

function eTecnico(n: ts.Node): boolean {
  for (let p: ts.Node | undefined = n.parent, figlio: ts.Node = n; p; figlio = p, p = p.parent) {
    if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p)) return true;
    // «'use client'» e le altre direttive: una stringa da sola su una riga.
    if (ts.isExpressionStatement(p) && p.expression === figlio) return true;
    if (ts.isJsxAttribute(p) && ATTRIBUTI_TECNICI.has(p.name.getText())) return true;
    if (ts.isPropertyAssignment(p) && p.name === figlio) return true;
    if (ts.isCallExpression(p) && p.arguments.includes(figlio as ts.Expression)) {
      const chi = ts.isPropertyAccessExpression(p.expression) ? p.expression.name.text : p.expression.getText();
      if (CHIAMATE_TECNICHE.has(chi)) return true;
    }
    if (ts.isElementAccessExpression(p) || ts.isTypeNode(p) || ts.isCaseClause(p)) return true;
    if (ts.isBinaryExpression(p) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(p.operatorToken.kind)) return true;
  }
  return false;
}

function eUnaFrase(t: string): boolean {
  if (!/\p{L}/u.test(t)) return false;
  // Una parola sola, minuscola, senza accenti né puntini: un nome tecnico, non una frase.
  if (/^[a-z][a-zA-Z0-9_\-:.\/]*$/.test(t)) return false;
  // Elenchi di colonne («id, name, price»): tecnici.
  if (/^[a-z_][a-z0-9_]*(\s*,\s*[a-z_][a-z0-9_.*!:()]*)+$/.test(t)) return false;
  return true;
}

export function frasiScritteDallaPagina(percorso: string): string[] {
  const testo = readFileSync(join(process.cwd(), percorso), 'utf8');
  const sorgente = ts.createSourceFile(percorso, testo, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const frasi = new Set<string>();
  const visita = (n: ts.Node) => {
    let t: string | null = null;
    if (ts.isJsxText(n)) t = n.getText(sorgente).replace(/\s+/g, ' ').trim();
    else if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && !eTecnico(n)) t = n.text;
    else if (ts.isTemplateExpression(n) && !eTecnico(n)) t = testoDelTemplate(n, sorgente);
    if (t !== null && eUnaFrase(t.trim())) frasi.add(t.trim());
    if (ts.isTemplateExpression(n)) {
      // Le espressioni dentro un template possono avere le loro stringhe («${n === 1 ? 'negozio' : 'negozi'}»).
      for (const span of n.templateSpans) ts.forEachChild(span.expression, visita), visita(span.expression);
      return;
    }
    ts.forEachChild(n, visita);
  };
  visita(sorgente);
  return [...frasi].sort((a, b) => a.localeCompare(b, 'it'));
}
