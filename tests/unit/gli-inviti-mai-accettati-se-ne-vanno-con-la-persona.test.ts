import { describe, it, expect } from 'vitest';
import { togliDallaNewsletter, togliGliInvitiNonAccettati, TABELLE_CON_DATI_PERSONALI } from '@/lib/account/cancellazione';

/**
 * 4/12/2026, sera (collaudo dei permessi) — GLI INVITI MAI ACCETTATI SE NE VANNO CON LA PERSONA.
 *
 * Un negozio invita Marta nel suo pannello scrivendo marta@forno.it (migrations/999zq,
 * collaboratori_del_negozio). Finché Marta non accetta, la riga ha solo l'email: se Marta chiede di
 * cancellare il suo account, la cascata del database non la trova, e la sua email resterebbe nel
 * pannello del negozio per sempre. Queste prove dicono che la si cerca per email e la si toglie, che
 * gli inviti già accettati restano alla cascata, e che una pulizia non riuscita non ferma la
 * cancellazione (oggi nessuna schermata fa entrare un invitato, e prima della migrazione la tabella
 * non c'è).
 */

type Operazione = { tabella: string; op: string; filtri: Array<[string, string, unknown]> };

function adminFinto(opzioni: { email?: string | null; erroreInviti?: { code?: string; message: string }; lancia?: boolean } = {}) {
  const diario: Operazione[] = [];
  const from = (tabella: string) => {
    const voce: Operazione = { tabella, op: '', filtri: [] };
    const c: Record<string, unknown> = {};
    c.delete = () => {
      if (opzioni.lancia && tabella === 'collaboratori_del_negozio') throw new Error('rete giù');
      voce.op = 'delete';
      diario.push(voce);
      return c;
    };
    for (const f of ['eq', 'is', 'ilike']) {
      c[f] = (col: string, val: unknown) => {
        voce.filtri.push([f, col, val]);
        return c;
      };
    }
    c.then = (ok: (v: unknown) => unknown) =>
      Promise.resolve({ error: tabella === 'collaboratori_del_negozio' ? (opzioni.erroreInviti ?? null) : null }).then(ok);
    return c;
  };
  const admin = {
    from,
    auth: { admin: { getUserById: async () => ({ data: { user: { email: opzioni.email === undefined ? 'Marta@Forno.it' : opzioni.email } }, error: null }) } },
  };
  return { admin: admin as never, diario };
}

describe('gli inviti mai accettati, quando la persona chiede di essere cancellata', () => {
  it('si cercano per email, minuscola e senza spazi, e solo quelli senza persona collegata', async () => {
    const { admin, diario } = adminFinto();
    await togliGliInvitiNonAccettati(admin, '  Marta@Forno.it ', 'u1');
    expect(diario).toEqual([
      { tabella: 'collaboratori_del_negozio', op: 'delete', filtri: [['eq', 'email', 'marta@forno.it'], ['is', 'collaboratore_id', null]] },
    ]);
  });

  it('la pulizia della newsletter, che legge già l’email, toglie anche gli inviti', async () => {
    const { admin, diario } = adminFinto();
    const esito = await togliDallaNewsletter(admin, 'u1');
    expect(esito).toBeNull();
    expect(diario.map((d) => d.tabella)).toEqual(['collaboratori_del_negozio', 'newsletter_subscribers']);
  });

  it('se la tabella non c’è ancora la cancellazione va avanti; se la pulizia cade, lo si dice a chi chiama', async () => {
    const manca = adminFinto({ erroreInviti: { code: 'PGRST205', message: 'Could not find the table' } });
    expect(await togliDallaNewsletter(manca.admin, 'u1'), 'tabella mancante').toBeNull();
    expect(manca.diario.some((d) => d.tabella === 'newsletter_subscribers'), 'la newsletter si ripulisce comunque').toBe(true);
    // Secondo collaudo, 4/12 notte: una pulizia caduta tornava solo nel registro, e con l'account già
    // chiuso l'email non si ritrovava più. Adesso ferma la cancellazione al ②bis, come la newsletter.
    const caduta = adminFinto({ erroreInviti: { code: '57014', message: 'timeout' } });
    expect(await togliDallaNewsletter(caduta.admin, 'u1')).toMatchObject({ tabella: 'collaboratori_del_negozio', colonna: 'email', sopravvive: true });
    expect(caduta.diario.some((d) => d.tabella === 'newsletter_subscribers'), 'la newsletter si ripulisce comunque').toBe(true);
    // Il client vero non lancia sugli errori di rete (li restituisce): un lancio è un client ridotto, e non ferma niente.
    const lancia = adminFinto({ lancia: true });
    expect(await togliDallaNewsletter(lancia.admin, 'u1')).toBeNull();
  });

  it('senza email non si tocca niente', async () => {
    const { admin, diario } = adminFinto({ email: null });
    await togliDallaNewsletter(admin, 'u1');
    expect(diario).toEqual([]);
  });

  it('gli inviti non stanno nell’elenco delle righe da svuotare: un segnaposto uguale per tutti scontrerebbe col vincolo «un’email per negozio»', () => {
    expect(TABELLE_CON_DATI_PERSONALI.map((t) => t.tabella)).not.toContain('collaboratori_del_negozio');
    expect(TABELLE_CON_DATI_PERSONALI.map((t) => t.tabella)).toContain('note_sui_clienti');
  });
});
