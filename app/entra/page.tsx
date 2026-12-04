import { CheckCircle2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import TramaNascosta from '@/components/armonia/TramaNascosta';
import { FIRMA_MYCITY, tokenCss } from '@/lib/armonia';
import { ABBONAMENTO_NEGOZI_ACCESO } from '@/lib/funzioni-al-lancio';
import { FRASE_PREZZO_NEGOZI } from '@/app/seller/earnings/commissione';
import { PARAMETRO_PORTATORE, indirizzoVendi, nomeDelPortatore, portatoreValido } from '@/lib/portatori';

/**
 * 4/12/2026 — /entra: LA PAGINA PER IL NEGOZIANTE CHE ARRIVA DA UN LINK DI QUALCUN ALTRO.
 *
 * Associazioni di commercianti, un fornitore che rifornisce i bar, agenti: scrivono ai loro soci un
 * link `/entra?da=<portatore>`. Il negoziante deve capire in dieci secondi cosa gli succede PRIMA che
 * gli si chieda un account: per questo la pagina spiega e ha un bottone solo. Prima la pagina «Vendi»
 * chiedeva l'accesso senza dire niente.
 *
 * Il portatore viaggia nell'indirizzo, non in un cookie (nessun consenso da chiedere): questa pagina lo
 * passa al bottone → /sell?da=… → /api/seller/apply. Il nome leggibile («Ti ha mandato qui …») compare
 * solo per gli slug dell'elenco fisso di lib/portatori.ts; uno slug sconosciuto ma scritto bene non
 * mostra nessun nome e viaggia lo stesso.
 *
 * Il prezzo non si scrive a mano: arriva da `FRASE_PREZZO_NEGOZI`, la frase unica che leggono tutte le
 * pagine (tests/unit/ai-negozi-diciamo-un-prezzo-solo.test.tsx).
 *
 * ARMONIA NASCOSTA (skill armonia): firma di MyCity, trama solo nei margini (mai dietro al testo),
 * spazi di Fibonacci e titoli sulla scala aurea. Niente simboli visibili, niente luna, e niente
 * sul bottone o sul prezzo.
 */
export const metadata = {
  title: 'Iscrivi il tuo negozio · MyCity',
  description:
    'Entrare su MyCity è semplice: la pagina del tuo negozio la prepariamo noi, tu la guardi e confermi. I clienti restano tuoi.',
  alternates: { canonical: '/entra' },
};

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function EntraPage({ searchParams }: Props) {
  const parametri = await searchParams;
  const grezzo = parametri[PARAMETRO_PORTATORE];
  const portatore = portatoreValido(Array.isArray(grezzo) ? grezzo[0] : grezzo);
  const nome = nomeDelPortatore(portatore);

  // Con l'abbonamento acceso «gratis» non sarebbe vero: la prima riga lascia il posto alla frase del prezzo.
  const punti = [
    ...(ABBONAMENTO_NEGOZI_ACCESO ? [] : ['Entrare è gratis.']),
    'La pagina del tuo negozio la prepariamo noi: tu la guardi e confermi.',
    FRASE_PREZZO_NEGOZI,
    'I clienti restano tuoi.',
  ];

  return (
    <div className="relative isolate overflow-hidden" style={tokenCss(FIRMA_MYCITY)}>
      <TramaNascosta firma={FIRMA_MYCITY} className="-z-10 text-ink-500" />
      <div className="container mx-auto max-w-2xl px-4 py-f5 sm:px-6">
        {nome && (
          <p className="mb-f2 inline-block rounded-full bg-primary-100 px-f2 py-1 text-sm font-semibold text-primary-800">
            Ti ha mandato qui {nome}.
          </p>
        )}
        <h1 className="mb-f3 font-serif text-3xl font-extrabold leading-tight text-ink-900 sm:text-aurea-2 break-words">
          Porta il tuo negozio su MyCity
        </h1>

        <ul className="mb-f4 space-y-f2">
          {punti.map((punto) => (
            <li key={punto} className="flex items-start gap-f2 text-lg leading-relaxed text-ink-700">
              <CheckCircle2 size={22} strokeWidth={2.2} className="mt-0.5 shrink-0 text-olive-600" aria-hidden />
              <span className="min-w-0 [overflow-wrap:anywhere]">{punto}</span>
            </li>
          ))}
        </ul>

        <Button href={indirizzoVendi(portatore)} size="lg" className="w-full sm:w-auto">
          Iscrivi il tuo negozio
        </Button>
      </div>
    </div>
  );
}
