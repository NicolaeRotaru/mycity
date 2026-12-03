import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { cartellaDelleFotoDelReso, secchioDelleFotoDelReso } from '@/lib/storage/foto-del-reso';
import { attributoAccept, regolaDelSecchio, secchioConosciuto } from '@/lib/storage/regole-secchi';
import { SECCHI_CON_FILE_PERSONALI, cancellaFilePersonali } from '@/lib/account/cancellazione';

/**
 * 3/12/2026 (ondata 3) — LE FOTO DEI RESI STAVANO ANCORA NEL MAGAZZINO PUBBLICO.
 *
 * Il codice per il magazzino chiuso `returns` c'era gia' (modulo del reso, scheda del negozio,
 * link a scadenza), ma restava spento: `returns` non aveva la sua riga in
 * lib/storage/regole-secchi.ts, quindi la foto del pacco rotto, spesso con l'etichetta e
 * l'indirizzo del cliente, finiva ancora in `products`, che chiunque col link puo' aprire.
 * Letto in produzione il 3/12/2026 alle 01:55: il magazzino `returns` esiste, e' chiuso e ha le
 * due regole della migrazione 500. Queste prove girano sulle regole VERE, nessuna finta:
 *   · la foto del reso va in `returns`, nella cartella `<cliente>/<ordine>/` che la 500 vuole;
 *   · la regola nel codice dice la stessa cosa della 500 (chiuso, 10 MiB, gli stessi tipi);
 *   · cancellato l'account, la cartella del cliente in `returns` si svuota;
 *   · senza il magazzino nel deposito la cancellazione non si ferma;
 *   · la copia notturna copia `returns` e sa che l'app lo svuota da sola.
 */

type Voce = { name: string; id: string | null };

/** Un finto storage che ricorda cosa gli e' stato chiesto di cancellare. */
function fintoStorage(
  contenuto: Record<string, Record<string, string[]>>,
  errori: Record<string, string> = {},
) {
  const rimossi: Array<{ secchio: string; percorsi: string[] }> = [];
  const storage = {
    from(secchio: string) {
      return {
        async list(prefisso: string) {
          if (errori[secchio]) return { data: null, error: { message: errori[secchio], statusCode: '404' } };
          const cartelle = contenuto[secchio];
          if (!cartelle) return { data: [] as Voce[], error: null };
          const pezzi = prefisso.split('/');
          if (pezzi.length === 1) {
            const dentro = Object.keys(cartelle).filter((k) => k.startsWith(`${prefisso}/`));
            const nomi = new Set(dentro.map((k) => k.split('/')[1]));
            return { data: [...nomi].map((n) => ({ name: n, id: null })) as Voce[], error: null };
          }
          const file = cartelle[prefisso] ?? [];
          return { data: file.map((f) => ({ name: f, id: `id-${f}` })) as Voce[], error: null };
        },
        async remove(percorsi: string[]) {
          rimossi.push({ secchio, percorsi });
          return { data: [], error: null };
        },
      };
    },
  };
  return { storage, rimossi };
}

const RADICE = process.cwd();
const migrazione500 = readFileSync(join(RADICE, 'migrations', '500_le_foto_dei_resi_in_un_secchio_privato.sql'), 'utf8');

describe('la foto del reso va nel magazzino chiuso', () => {
  it('il modulo del reso carica in `returns`, nella cartella dell ordine', () => {
    expect(secchioConosciuto('returns'), '`returns` non ha la sua riga in lib/storage/regole-secchi.ts').toBe(true);
    const secchio = secchioDelleFotoDelReso();
    expect(secchio, 'la foto del pacco rotto finisce ancora nel magazzino pubblico').toBe('returns');
    // La 500 vuole `<cliente>/<ordine>/…`: la prima cartella la mette la porta, la seconda e' l'ordine.
    expect(cartellaDelleFotoDelReso(secchio, 'ordine-1')).toBe('ordine-1');
  });

  it('la regola di `returns` nel codice e quella della migrazione 500', () => {
    const r = regolaDelSecchio('returns');
    expect(r.pubblico, 'un magazzino chiuso dichiarato pubblico farebbe salvare un indirizzo aperto').toBe(false);
    expect(r.cartellaStaffAmmessa).toBe(false);
    expect(r.tettoNelDeposito).toBe(true);
    const testa = migrazione500.slice(migrazione500.indexOf('INSERT INTO storage.buckets'), migrazione500.indexOf('ON CONFLICT'));
    expect(testa).toContain("'returns', 'returns', false,");
    expect(testa).toContain(String(r.maxByte));
    const nelDeposito = [...testa.matchAll(/'(image\/[a-z]+)'/g)].map((m) => m[1]).sort();
    expect([...r.tipiAmmessi].sort()).toEqual(nelDeposito);
    expect(attributoAccept('returns').split(',')).toEqual([...r.tipiAmmessi]);
  });
});

describe('cancellato l account, le foto dei suoi resi spariscono', () => {
  it('la cartella del cliente in `returns` viene svuotata', async () => {
    expect(SECCHI_CON_FILE_PERSONALI as readonly string[]).toContain('returns');
    const { storage, rimossi } = fintoStorage({
      returns: { 'utente-1/ordine-1': ['1-pacco.jpg'], 'utente-2/ordine-9': ['1-altro.jpg'] },
    });
    const esito = await cancellaFilePersonali({ storage } as never, 'utente-1');
    const daiResi = rimossi.filter((r) => r.secchio === 'returns').flatMap((r) => r.percorsi);
    expect(daiResi, 'la foto del reso resta nel magazzino dopo la cancellazione dell account').toEqual([
      'utente-1/ordine-1/1-pacco.jpg',
    ]);
    expect(daiResi.some((p) => p.startsWith('utente-2/')), 'toccata la cartella di un altro cliente').toBe(false);
    expect(esito.errori).toEqual([]);
  });

  it('senza il magazzino nel deposito la cancellazione va avanti lo stesso', async () => {
    const { storage } = fintoStorage(
      { reviews: { 'utente-1/prodotto-9': ['foto.jpg'] } },
      { returns: 'Bucket not found' },
    );
    const esito = await cancellaFilePersonali({ storage } as never, 'utente-1');
    expect(esito.errori).toEqual([]);
    expect(esito.rimossi).toBeGreaterThan(0);
  });
});

describe('la copia notturna conosce `returns`', () => {
  const script = readFileSync(join(RADICE, 'scripts/backup-db.sh'), 'utf8');
  /** Fa girare in bash la riga vera dello script, senza variabili d'ambiente in mezzo. */
  const valore = (nome: string) => {
    const riga = script.match(new RegExp(`^${nome}=.*$`, 'm'))?.[0];
    expect(riga, `${nome} non c'e' piu' in scripts/backup-db.sh`).toBeTruthy();
    const env = { ...process.env };
    delete env.STORAGE_SYNC_BUCKETS;
    return execFileSync('bash', ['-c', `${riga}\nprintf '%s' "$${nome}"`], { env })
      .toString()
      .split(/\s+/)
      .filter(Boolean);
  };

  it('di notte copia anche il magazzino delle foto dei resi', () => {
    expect(valore('SECCHI_FOTO'), 'le foto nuove dei resi non finiscono nella copia notturna').toContain('returns');
  });

  it('e sa che e l app a svuotarlo, quando cancella un account', () => {
    expect(valore('SECCHI_SVUOTATI_DALL_APP')).toContain('returns');
  });
});
