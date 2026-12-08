import Link from 'next/link';
import { ArrowRight, Check, MessageCircle } from 'lucide-react';
import { ABBONAMENTO_UNICO, COME_SI_ATTIVA, RIGA_VERSIONE_GRATIS, bottonePerAttivare } from '@/lib/agenzia/abbonamento-unico';
import { condizioniAbbonamento } from '@/lib/agenzia/preventivo';
import { FRASE_CONTANTI } from '@/lib/agenzia/pagamento-servizi';

/**
 * L'ABBONAMENTO UNICO, NEL PANNELLO DEL VENDITORE — 07/12/2026 (lib/agenzia/abbonamento-unico.ts).
 *
 * Al posto delle tre card Base, Business e Premium: una riga col prezzo, una che dice che c'è anche la
 * versione gratis, e un bottone che apre WhatsApp per farlo attivare a mano. Niente scelta di fascia e
 * niente cassa: il 9/12 arriva il listino nuovo nel database.
 * Prima del bottone, disdetta e commissione sul venduto (R07: si leggono prima di chiedere l'attivazione),
 * senza «il primo mese costa la metà»: col listino nuovo il primo mese è gratis.
 * Niente hook: si disegna uguale dentro un componente del browser o del server.
 */
export default function AbbonamentoUnico({ attivita, email }: { attivita?: string | null; email?: string | null }) {
  const bottone = bottonePerAttivare(process.env.NEXT_PUBLIC_WHATSAPP_NUMBER, attivita, email);
  const classe = 'mt-f2 inline-flex items-center gap-2 rounded-lg bg-primary-700 px-5 py-2.5 font-semibold text-white hover:bg-primary-800';
  return (
    <div data-testid="abbonamento-unico" className="mt-f2 rounded-xl border-2 border-primary-700 bg-white p-f2">
      <p className="font-serif text-lg font-bold text-ink-900">{ABBONAMENTO_UNICO}</p>
      <p className="mt-f1 text-sm text-ink-700">{RIGA_VERSIONE_GRATIS}</p>
      <ul className="mt-f1 space-y-1 text-sm text-ink-800">
        {condizioniAbbonamento(false).map((frase) => (
          <li key={frase} className="flex gap-2"><Check size={16} className="mt-0.5 shrink-0 text-olive-700" aria-hidden /> {frase}</li>
        ))}
      </ul>
      <p className="mt-f1 text-xs text-ink-600">{COME_SI_ATTIVA} {FRASE_CONTANTI}</p>
      {bottone.esterno ? (
        <a href={bottone.href} target="_blank" rel="noopener noreferrer" className={classe}>
          <MessageCircle size={18} aria-hidden /> {bottone.testo}
        </a>
      ) : (
        <Link href={bottone.href} className={classe}>
          {bottone.testo} <ArrowRight size={18} aria-hidden />
        </Link>
      )}
    </div>
  );
}
