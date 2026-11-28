import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

/**
 * CUC EMOJI-GIRO2 — I titoli con la faccina in testa rimasti nei file del giro 2 (la prova
 * onda3-cucitura-r06-010 li lasciava stare in ASPETTANO_IL_GIRO2): moderazione degli utenti, resi
 * (avanza, decide), abbonamenti, contestazioni, pagamento senza ordine, quadratura, rimborsi dal
 * cruscotto. La regola del sito è già scelta (migrazione 215, R31-024, CUC-R06-010): niente faccine
 * nei titoli di campanelle, avvisi agli amministratori e oggetti delle email. Restano in attesa solo i
 * file che le sessioni del giro 3 stanno lavorando adesso.
 */
const FACCINA_IN_TESTA = /^\s*[\p{Extended_Pictographic}✀-➿️]/u;
const NOMI_DEI_TITOLI = new Set(['title', 'titolo', 'subject', 'oggetto']);

const SISTEMATI = [
  'app/api/admin/users/[id]/moderate/route.ts',
  'app/api/orders/cod/route.ts',
  'app/api/returns/[id]/avanza/route.ts',
  'app/api/returns/[id]/decide/route.ts',
  'lib/stripe/webhook/abbonamenti.ts',
  'lib/stripe/webhook/contestazione-parziale-vinta.ts',
  'lib/stripe/webhook/dispute.ts',
  'lib/stripe/webhook/pagamento-senza-ordine.ts',
  'lib/stripe/webhook/quadratura.ts',
  'lib/stripe/webhook/rimborsi-da-fuori.ts',
  'lib/stripe/webhook/rimborsi.ts',
];

function testiDi(e: ts.Expression): string[] {
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return [e.text];
  if (ts.isTemplateExpression(e)) return [e.head.text];
  if (ts.isParenthesizedExpression(e)) return testiDi(e.expression);
  if (ts.isConditionalExpression(e)) return [...testiDi(e.whenTrue), ...testiDi(e.whenFalse)];
  return [];
}

function titoli(file: string): string[] {
  const fonte = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const fuori: string[] = [];
  const visita = (n: ts.Node) => {
    if (ts.isPropertyAssignment(n) && NOMI_DEI_TITOLI.has(n.name.getText(fonte))) fuori.push(...testiDi(n.initializer));
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'notifyAdmins' && n.arguments[0]) {
      fuori.push(...testiDi(n.arguments[0]));
    }
    ts.forEachChild(n, visita);
  };
  visita(fonte);
  return fuori;
}

describe('CUC EMOJI-GIRO2 — i file del giro 2 non hanno più titoli con la faccina in testa', () => {
  it.each(SISTEMATI)('%s', (file) => {
    const tutti = titoli(file);
    expect(tutti.filter((t) => FACCINA_IN_TESTA.test(t)), 'titoli che cominciano con una faccina').toEqual([]);
  });

  it('la prova vede i titoli che c erano (senza faccina)', () => {
    expect(titoli('app/api/admin/users/[id]/moderate/route.ts')).toContain('Negozio approvato');
    expect(titoli('app/api/returns/[id]/decide/route.ts')).toEqual(expect.arrayContaining(['Reso approvato', 'Reso rifiutato']));
    expect(titoli('lib/stripe/webhook/dispute.ts')).toEqual(expect.arrayContaining(['La banca chiede informazioni su un pagamento', 'Chargeback perso']));
    expect(titoli('lib/stripe/webhook/abbonamenti.ts')).toContain('Abbonamento attivo');
  });

  it('nella prova di tutto il sito restano in attesa solo i file del giro 3', () => {
    const guardia = readFileSync('tests/unit/onda3-cucitura-r06-010-nessun-avviso-comincia-con-una-faccina.test.ts', 'utf8');
    const elenco = /const ASPETTANO_IL_GIRO2 = new Set\(\[([\s\S]*?)\]\);/.exec(guardia)?.[1] ?? '';
    const file = [...elenco.matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();
    expect(file).toEqual(['app/api/returns/create/route.ts', 'lib/stripe/payout.ts', 'lib/stripe/webhook/fascia-al-pagamento.ts', 'lib/stripe/webhook/ordini.ts']);
    for (const f of SISTEMATI) expect(file).not.toContain(f);
  });
});
