/** Equipment: the company's register of owned and rented machines, where each is, and its daily readings. */
import { z } from 'zod';
import { maybe } from './fields.js';
import { optionalDate, optionalText, trimmed } from './schemas.js';
import { attachmentIds, optionalId, requiredDate, round2 } from './site.js';

export const EQUIPMENT_MEASURES = ['clock', 'distance', 'output'] as const;
export type EquipmentMeasure = (typeof EQUIPMENT_MEASURES)[number];
export const EQUIPMENT_MEASURE_LABELS: Record<EquipmentMeasure, string> = {
  clock: 'Hour meter',
  distance: 'Distance meter',
  output: 'Output produced',
};
export const EQUIPMENT_MEASURE_UNITS: Record<EquipmentMeasure, string> = { clock: 'hours', distance: 'km', output: 'cum' };
export const RENT_PERIODS = ['hour', 'day', 'month'] as const;
export type RentPeriod = (typeof RENT_PERIODS)[number];

export const equipmentSchema = z
  .object({
    name: trimmed(150).min(2, 'Enter a name'),
    /** Registration or serial number; unique in the company. */
    code: trimmed(40).min(1, 'Enter the equipment number'),
    category: optionalText(60),
    make: optionalText(80),
    model: optionalText(80),
    measure: z.enum(EQUIPMENT_MEASURES).default('clock'),
    unit: trimmed(20).min(1, 'Enter a unit'),
    fuelMaterialId: optionalId,
    /** Units run per unit of fuel, e.g. 0.2 hours a litre or 8 km a litre. */
    expectedMileage: maybe(0, 1e6, 'Enter a number'),
    ownership: z.enum(['owned', 'rented']).default('rented'),
    vendorId: optionalId,
    purchaseDate: optionalDate,
    purchaseAmount: maybe(0, 1e12, 'Enter an amount'),
    rentRate: maybe(0, 1e9, 'Enter a rate'),
    rentPer: z.enum(RENT_PERIODS).default('day'),
    /** Service is due at this reading or on this date, whichever comes first. */
    serviceReading: maybe(0, 1e9, 'Enter a reading'),
    serviceDate: optionalDate,
    notes: optionalText(1000),
  })
  .refine((e) => e.ownership === 'owned' || !!e.vendorId, { message: 'Pick who it is rented from', path: ['vendorId'] });
export type EquipmentBody = z.output<typeof equipmentSchema>;

export const equipmentMoveSchema = z.object({ projectId: optionalId, date: requiredDate, note: optionalText(300) });
export const equipmentActiveSchema = z.object({ active: z.boolean() });

export const equipmentReadingSchema = z
  .object({
    date: requiredDate,
    shift: z.union([z.enum(['day', 'night']), z.literal(''), z.null()]).optional().transform((v) => v || null),
    opening: maybe(0, 1e9, 'Enter a reading'),
    closing: maybe(0, 1e9, 'Enter a reading'),
    /** Output machines: how much was produced. Meters: worked out from the two readings. */
    quantity: maybe(0, 1e9, 'Enter a quantity'),
    idleHours: maybe(0, 24, 'Enter 0 to 24 hours'),
    /** The meter was replaced or reset, so it may start below the last reading. */
    meterReset: z.boolean().default(false),
    taskId: optionalId,
    operator: optionalText(100),
    note: optionalText(500),
    attachmentIds,
  })
  .refine((r) => r.opening === null || r.closing === null || r.closing >= r.opening, { message: 'Closing can’t be below the opening reading', path: ['closing'] });
export type EquipmentReadingBody = z.output<typeof equipmentReadingSchema>;

export const equipmentDocumentSchema = z.object({
  name: trimmed(100).min(2, 'Name the document, e.g. Insurance'),
  number: optionalText(60),
  expiresOn: optionalDate,
  attachmentIds,
});

export const equipmentServiceSchema = z.object({
  date: requiredDate,
  reading: maybe(0, 1e9, 'Enter a reading'),
  details: trimmed(500).min(2, 'Say what was done'),
  nextReading: maybe(0, 1e9, 'Enter a reading'),
  nextDate: optionalDate,
});

/** Something about a machine that needs attention soon. */
export interface EquipmentAlert {
  kind: 'service' | 'document';
  text: string;
  overdue: boolean;
}

export interface EquipmentRow {
  id: string;
  version: number;
  name: string;
  code: string;
  category: string | null;
  make: string | null;
  model: string | null;
  measure: EquipmentMeasure;
  unit: string;
  ownership: 'owned' | 'rented';
  vendor: { id: string; name: string } | null;
  project: { id: string; name: string } | null;
  active: boolean;
  lastReading: { date: string; closing: number | null; quantity: number } | null;
  alerts: EquipmentAlert[];
}

export interface EquipmentReadingView {
  id: string;
  date: string;
  project: { id: string; name: string } | null;
  shift: 'day' | 'night' | null;
  opening: number | null;
  closing: number | null;
  quantity: number;
  idleHours: number | null;
  task: { id: string; name: string } | null;
  operator: string | null;
  note: string | null;
  by: string | null;
}

export interface EquipmentDetail extends EquipmentRow {
  fuel: { id: string; name: string; unit: string } | null;
  expectedMileage: number | null;
  purchaseDate: string | null;
  purchaseAmount: number | null;
  rentRate: number | null;
  rentPer: RentPeriod;
  serviceReading: number | null;
  serviceDate: string | null;
  notes: string | null;
  readings: EquipmentReadingView[];
  moves: { id: string; date: string; project: string | null; note: string | null }[];
  documents: { id: string; name: string; number: string | null; expiresOn: string | null; attachments: unknown[] }[];
  services: { id: string; date: string; reading: number | null; details: string; by: string | null }[];
  /** Fuel issued to it from stock and what it ran, all time. */
  usage: { run: number; fuel: number; mileage: number | null };
  /** Expenses and bills booked on it, before GST; null for people who can't see money. */
  cost: number | null;
  expenses: { id: string; date: string; label: string; amount: number }[];
}

/** Units run per unit of fuel; null until both are known. */
export const mileage = (run: number, fuel: number) => (run > 0 && fuel > 0 ? round2(run / fuel) : null);
