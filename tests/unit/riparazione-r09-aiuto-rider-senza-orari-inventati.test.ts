/**
 * R09-011 — La pagina aiuto del fattorino prometteva il WhatsApp rider «Lun-Dom 7-23», un presidio che
 * nessuna fonte registra; poi la riga nuova prometteva «il gruppo dei rider». Il tasto apre invece una chat
 * col numero di MyCity (linkWhatsApp di NEXT_PUBLIC_WHATSAPP_NUMBER). La riga dice solo questo.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const pagina = readFileSync('app/rider/help/page.tsx', 'utf8');
const inizio = pagina.indexOf('href={whatsapp}');
// La voce intera del tasto, fino alla chiusura del link.
const voce = pagina.slice(inizio, pagina.indexOf('</a>', inizio));

describe('R09-011 · aiuto del fattorino: il tasto WhatsApp dice quello che fa', () => {
  it('controprova: il tasto è il link a WhatsApp e la voce si legge', () => {
    expect(inizio).toBeGreaterThan(0);
    expect(voce.length).toBeGreaterThan(50);
    expect(pagina).toMatch(/linkWhatsApp\(process\.env\.NEXT_PUBLIC_WHATSAPP_NUMBER/);
  });
  it('non promette un orario', () => {
    expect(voce).not.toMatch(/\b\d{1,2}\s*[-–:]\s*\d{1,2}\b|\bLun|\bdalle\b|tutti i giorni|24\s*\/\s*7|sempre attiv/i);
  });
  it('non promette un gruppo né una linea dedicata ai rider', () => {
    expect(voce).not.toMatch(/gruppo|WhatsApp rider|linea (dedicata|rider)|canale rider/i);
  });
  it('descrive la chat con MyCity', () => {
    expect(voce).toMatch(/Apre una chat WhatsApp con MyCity/);
  });
});
