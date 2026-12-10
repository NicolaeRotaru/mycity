import { generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';

/**
 * CERTIFICATI DI PROVA, FATTI AL MOMENTO — 10/12/2026 (quarto giro del pulsante «Genera il mio sito»).
 *
 * Il collaudo chiedeva di provare i guasti TLS con un server HTTPS vero (certificato autofirmato, autorità
 * sconosciuta, nome sbagliato), non con una finta dell'errore. Servono certificati: qui si scrivono in memoria a
 * ogni giro, con le chiavi di `node:crypto`. Niente chiavi salvate nel repository, niente `openssl` da installare
 * (la prova gira uguale su Linux, sulla CI e su Windows). Valgono un giorno: nessuno scade fra un giro e l'altro.
 *
 * È il minimo di X.509 che serve: versione 3, nome comune, validità, chiave pubblica EC P-256, firma
 * ecdsa-with-SHA256, e due estensioni (basicConstraints per l'autorità, subjectAltName per il nome o l'IP).
 */

// --- DER, il minimo indispensabile ---------------------------------------------------------------------------
const lunghezza = (n: number): Buffer => {
  if (n < 0x80) return Buffer.from([n]);
  const byte: number[] = [];
  for (let x = n; x > 0; x >>= 8) byte.unshift(x & 0xff);
  return Buffer.from([0x80 | byte.length, ...byte]);
};
const tlv = (tag: number, contenuto: Buffer): Buffer => Buffer.concat([Buffer.from([tag]), lunghezza(contenuto.length), contenuto]);
const seq = (...parti: Buffer[]) => tlv(0x30, Buffer.concat(parti));
const set = (...parti: Buffer[]) => tlv(0x31, Buffer.concat(parti));
const intero = (b: Buffer) => tlv(0x02, b[0] & 0x80 ? Buffer.concat([Buffer.from([0]), b]) : b);
const oid = (testo: string): Buffer => {
  const n = testo.split('.').map(Number);
  const out = [40 * n[0] + n[1]];
  for (const v of n.slice(2)) {
    const pezzi = [v & 0x7f];
    for (let x = v >> 7; x > 0; x >>= 7) pezzi.unshift(0x80 | (x & 0x7f));
    out.push(...pezzi);
  }
  return tlv(0x06, Buffer.from(out));
};
const utf8 = (s: string) => tlv(0x0c, Buffer.from(s, 'utf8'));
const bit = (b: Buffer) => tlv(0x03, Buffer.concat([Buffer.from([0]), b]));
const ottetti = (b: Buffer) => tlv(0x04, b);
const utc = (d: Date) => {
  const p = (x: number) => String(x).padStart(2, '0');
  return tlv(0x17, Buffer.from(`${p(d.getUTCFullYear() % 100)}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`));
};
const esplicito = (n: number, b: Buffer) => tlv(0xa0 | n, b);

const ECDSA_SHA256 = seq(oid('1.2.840.10045.4.3.2'));
const nome = (cn: string) => seq(set(seq(oid('2.5.4.3'), utf8(cn))));
const pem = (tipo: string, der: Buffer) => `-----BEGIN ${tipo}-----\n${der.toString('base64').match(/.{1,64}/g)!.join('\n')}\n-----END ${tipo}-----\n`;

export type Certificato = { cert: string; key: string; chiave: KeyObject; cn: string };

/**
 * Un certificato. `firmatoDa` assente = autofirmato. `autorita` = può firmare altri certificati.
 * `ip` / `dns` = il nome per cui vale (subjectAltName).
 */
/**
 * Il numero di serie: 8 byte casuali, col primo fra 0x01 e 0x7f. Quinto collaudo: col primo a 0x00 e il secondo
 * sotto 0x80 il numero non è scritto nel modo più corto, il DER non è valido e il certificato viene rifiutato.
 * Succedeva una volta su 256, e la prova diventava rossa a caso.
 */
export const seriale = (casuali: Buffer = randomBytes(8)): Buffer => {
  const b = Buffer.from(casuali);
  b[0] = 1 + (b[0] % 0x7f);
  return b;
};

export function certificato(o: { cn: string; autorita?: boolean; ip?: string; dns?: string; firmatoDa?: Certificato }): Certificato {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const ora = Date.now();
  const estensioni: Buffer[] = [];
  if (o.autorita) estensioni.push(seq(oid('2.5.29.19'), tlv(0x01, Buffer.from([0xff])), ottetti(seq(tlv(0x01, Buffer.from([0xff]))))));
  const nomi: Buffer[] = [];
  if (o.ip) nomi.push(tlv(0x87, Buffer.from(o.ip.split('.').map(Number))));
  if (o.dns) nomi.push(tlv(0x82, Buffer.from(o.dns)));
  if (nomi.length) estensioni.push(seq(oid('2.5.29.17'), ottetti(seq(...nomi))));
  const tbs = seq(
    esplicito(0, intero(Buffer.from([2]))),
    intero(seriale()),
    ECDSA_SHA256,
    nome(o.firmatoDa?.cn ?? o.cn),
    seq(utc(new Date(ora - 3_600_000)), utc(new Date(ora + 86_400_000))),
    nome(o.cn),
    publicKey.export({ type: 'spki', format: 'der' }),
    ...(estensioni.length ? [esplicito(3, seq(...estensioni))] : []),
  );
  const firma = sign('sha256', tbs, o.firmatoDa?.chiave ?? privateKey);
  const der = seq(tbs, ECDSA_SHA256, bit(firma));
  return { cert: pem('CERTIFICATE', der), key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, chiave: privateKey, cn: o.cn };
}
