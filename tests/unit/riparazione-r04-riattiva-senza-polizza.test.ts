import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { motivoPerNonApprovare } from '@/lib/admin/regole-approvazione';

/**
 * R04 (11/12/2026) — «Riattiva» non rimette in servizio un fattorino in scooter senza polizza.
 *
 * Con la polizza scaduta il sospeso restava fermo; senza polizza tornava a consegnare. Ora la
 * polizza che manca vale almeno come quella scaduta, per i mezzi che la chiedono. La bici, che la
 * polizza non la chiede, resta com'era. La data di oggi la dà l'orologio finto.
 */

const DOCUMENTO = { kyc_id_doc_front_url: 'kyc/fronte.jpg', kyc_selfie_url: 'kyc/selfie.jpg' };
const PATENTE = { rider_license_url: 'kyc/patente.jpg', rider_license_expires_on: '2030-01-31' };
const SOSPESO = { role: 'rider', approval_status: 'suspended', approved_by: 'staff-1' };

const riattiva = (profilo: Record<string, unknown>) =>
  motivoPerNonApprovare({ ...SOSPESO, ...profilo } as Parameters<typeof motivoPerNonApprovare>[0], 'reactivate');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-11T10:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('riattivare un fattorino sospeso: la polizza che manca vale come quella scaduta', () => {
  it('in scooter senza polizza non si riattiva', () => {
    const motivo = riattiva({ rider_vehicle_type: 'SCOOTER', ...DOCUMENTO, ...PATENTE, rider_insurance_url: null });
    expect(motivo, 'lo scooter senza polizza torna a consegnare').not.toBeNull();
    expect(motivo).toMatch(/^Non si riattiva/);
    expect(motivo).toMatch(/polizza RC/);
  });

  it('in scooter senza polizza e senza altri documenti non si riattiva lo stesso', () => {
    expect(riattiva({ rider_vehicle_type: 'SCOOTER' })).toMatch(/polizza RC/);
  });

  it('in auto senza polizza non si riattiva: anche l’auto la chiede', () => {
    expect(riattiva({ rider_vehicle_type: 'CAR', ...DOCUMENTO, ...PATENTE, rider_insurance_url: '  ' })).toMatch(/polizza RC/);
  });

  it('controprova: in scooter con la polizza valida si riattiva', () => {
    expect(
      riattiva({
        rider_vehicle_type: 'SCOOTER',
        ...DOCUMENTO,
        ...PATENTE,
        rider_insurance_url: 'kyc/rc.pdf',
        rider_insurance_expires_on: '2026-12-11',
      }),
    ).toBeNull();
  });

  it('controprova: in scooter con la polizza scaduta resta fermo come prima', () => {
    expect(
      riattiva({
        rider_vehicle_type: 'SCOOTER',
        ...DOCUMENTO,
        ...PATENTE,
        rider_insurance_url: 'kyc/rc.pdf',
        rider_insurance_expires_on: '2026-12-10',
      }),
    ).toMatch(/Non si riattiva: polizza RC scaduta il 10\/12\/2026/);
  });

  it('in scooter con la polizza scaduta e senza patente non si riattiva', () => {
    const motivo = riattiva({
      rider_vehicle_type: 'SCOOTER',
      ...DOCUMENTO,
      rider_insurance_url: 'kyc/rc.pdf',
      rider_insurance_expires_on: '2026-12-10',
    });
    expect(motivo, 'lo scooter con la polizza scaduta e un altro documento mancante torna a consegnare').not.toBeNull();
    expect(motivo).toMatch(/^Non si riattiva: polizza RC scaduta il 10\/12\/2026/);
  });

  it('in scooter con la polizza senza data e senza selfie non si riattiva', () => {
    const motivo = riattiva({
      rider_vehicle_type: 'SCOOTER',
      kyc_id_doc_front_url: 'kyc/fronte.jpg',
      ...PATENTE,
      rider_insurance_url: 'kyc/rc.pdf',
      rider_insurance_expires_on: null,
    });
    expect(motivo, 'lo scooter con la polizza senza data e un altro documento mancante torna a consegnare').not.toBeNull();
    expect(motivo).toMatch(/^Non si riattiva: polizza RC senza data di scadenza/);
  });

  it('controprova: in scooter con la polizza valida e senza patente resta com’era (la patente non è di questa regola)', () => {
    expect(
      riattiva({
        rider_vehicle_type: 'SCOOTER',
        ...DOCUMENTO,
        rider_insurance_url: 'kyc/rc.pdf',
        rider_insurance_expires_on: '2027-06-30',
      }),
    ).toBeNull();
  });

  it('controprova: in bici, che la polizza non la chiede, si riattiva senza polizza come prima', () => {
    for (const mezzo of ['BIKE', 'EBIKE']) {
      expect(riattiva({ rider_vehicle_type: mezzo, ...DOCUMENTO, rider_insurance_url: null }), mezzo).toBeNull();
    }
  });
});
