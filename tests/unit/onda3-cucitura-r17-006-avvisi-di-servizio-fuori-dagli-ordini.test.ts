import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

/**
 * CUC-R17-006 — Chi spegne «Aggiornamenti ordini» (`notif_order_updates`) non riceveva nemmeno gli
 * avvisi che con gli ordini non c'entrano: la sponsorizzazione attiva, l'abbonamento ai servizi attivo
 * o doppio, il premio dell'invito, il traguardo sbloccato e l'SOS di un fattorino agli amministratori.
 * Stavano nella categoria 'order', che il giro delle notifiche push spegne con quell'interruttore
 * (`vuole_notifica`, migrazione 115). Adesso sono 'system', la categoria degli avvisi di servizio.
 *
 * Qui si guarda: ① le campanelle scritte dal webhook di Stripe per sponsorizzazione e servizi (albero
 * di TypeScript: ogni oggetto dato a `.from('notifications').insert(...)` in quei due file); ② l'ultima
 * stesura, nell'ordine di applicazione delle migrazioni (LC_ALL=C, come tests/sql/harness/apply.sh),
 * delle tre funzioni del database che scrivono campanelle senza dire la categoria. Il comportamento
 * nel database vero lo prova tests/sql/rls/onda3-cucitura-r17-006-avvisi-di-servizio.test.sql.
 */

/** Le categorie delle campanelle scritte in un file: [titolo, categoria] per ogni insert su notifications. */
function campanelleDelFile(file: string): Array<{ titolo: string; categoria: string | null }> {
  const testo = readFileSync(file, 'utf8');
  const fonte = ts.createSourceFile(file, testo, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const fuori: Array<{ titolo: string; categoria: string | null }> = [];
  const testoDi = (e: ts.Expression | undefined): string | null => {
    if (!e) return null;
    if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return e.text;
    if (ts.isTemplateExpression(e)) return e.head.text + '…';
    return null;
  };
  const visita = (n: ts.Node) => {
    if (
      ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'insert'
      && ts.isCallExpression(n.expression.expression) && ts.isPropertyAccessExpression(n.expression.expression.expression)
      && n.expression.expression.expression.name.text === 'from'
      && testoDi(n.expression.expression.arguments[0]) === 'notifications'
    ) {
      const arg = n.arguments[0];
      const oggetti = arg && ts.isArrayLiteralExpression(arg) ? [...arg.elements] : arg ? [arg] : [];
      for (const o of oggetti) {
        if (!ts.isObjectLiteralExpression(o)) continue;
        const campo = (nome: string) => o.properties.find((p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && p.name.getText(fonte) === nome);
        fuori.push({ titolo: testoDi(campo('title')?.initializer) ?? '?', categoria: testoDi(campo('category')?.initializer) });
      }
    }
    ts.forEachChild(n, visita);
  };
  visita(fonte);
  return fuori;
}

const CARTELLA = join(process.cwd(), 'migrations');
const MIGRAZIONI = readdirSync(CARTELLA)
  .filter((f) => f.endsWith('.sql'))
  .sort((a, b) => (Buffer.from(a) < Buffer.from(b) ? -1 : Buffer.from(a) > Buffer.from(b) ? 1 : 0))
  .map((f) => ({ f, sql: readFileSync(join(CARTELLA, f), 'utf8').replace(/--[^\n]*/g, '') }));

/** Il corpo dell'ultima stesura di una funzione, nell'ordine di applicazione. */
function corpoFinale(funzione: string): { corpo: string; dove: string } {
  let esito = { corpo: '', dove: '' };
  const re = new RegExp(`CREATE\\s+(?:OR\\s+REPLACE\\s+)?FUNCTION\\s+public\\.${funzione}\\s*\\([\\s\\S]*?\\bAS\\s+(\\$[a-z_]*\\$)([\\s\\S]*?)\\1`, 'gi');
  for (const { f, sql } of MIGRAZIONI) for (const m of sql.matchAll(re)) esito = { corpo: m[2], dove: f };
  return esito;
}

describe('CUC-R17-006 — gli avvisi che non sono aggiornamenti d’ordine non stanno in «order»', () => {
  it('① sponsorizzazione attiva, abbonamento ai servizi attivo e doppio: categoria system', () => {
    const tutte = [
      ...campanelleDelFile('lib/stripe/webhook/sponsorizzati.ts'),
      ...campanelleDelFile('lib/stripe/webhook/servizi.ts'),
    ];
    expect(tutte.map((c) => c.titolo).sort()).toEqual(['Abbonamento …', 'Hai due abbonamenti ai servizi', 'Sponsorizzazione attiva']);
    for (const c of tutte) expect(c.categoria, `«${c.titolo}» si spegne con gli aggiornamenti d'ordine`).toBe('system');
  });

  it.each([
    ['reward_referrer_on_delivery', /'\/profile\/referral'\s*,\s*'system'/],
    ['unlock_achievement', /'\/profile\/achievements'\s*,\s*'system'/],
    ['notify_admins_on_sos', /'\/admin\/sos'\s*,\s*'system'/],
  ])('② %s scrive la campanella con la categoria system', (funzione, riga) => {
    const { corpo, dove } = corpoFinale(funzione);
    expect(corpo, `manca la definizione di ${funzione}`).not.toBe('');
    expect(corpo, `${dove}: la campanella non dice la categoria, e vale 'order' di serie`).toMatch(
      /INSERT\s+INTO\s+public\.notifications\s*\(\s*user_id\s*,\s*title\s*,\s*body\s*,\s*link\s*,\s*category\s*\)/i,
    );
    expect(corpo, dove).toMatch(riga);
  });

  it('② il premio dell’invito tiene il freno dei punti spenti prima del credito', () => {
    const { corpo } = corpoFinale('reward_referrer_on_delivery');
    const freno = corpo.search(/IF\s+NOT\s+public\.punti_fedelta_accesi\(\)\s+THEN\s+RETURN\s+NEW\s*;/i);
    expect(freno).toBeGreaterThanOrEqual(0);
    expect(corpo.search(/wallet_credit\s*\(/i)).toBeGreaterThan(freno);
  });

  it('② l’SOS nella campanella non comincia più con una faccina', () => {
    const { corpo } = corpoFinale('notify_admins_on_sos');
    expect(corpo).toMatch(/'SOS RIDER'/);
    expect(corpo).not.toMatch(/'\s*[\p{Extended_Pictographic}]/u);
  });
});
