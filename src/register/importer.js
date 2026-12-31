
// Imports the desk register into the bookings table.
// Rules: docs/register-import-rules.md.

import { clock } from '../clock.js';
import { parseCsv } from '../csv.js';
import { weekdayOf } from '../ist.js';
import { priceFor } from '../tariff.js';
import { getPitch, makeSlotId, openHoursOf } from '../venues.js';
import {
  isCancelled,
  normalisePhone,
  parseDate,
  parsePaid,
  parsePitch,
  parseRecurrence,
  parseTimeRange,
} from './parse.js';

export const GO_LIVE = '2026-12-15';

export const OUTCOMES = [
  'IMPORTED',
  'DUPLICATE',
  'CONFLICT_ONLINE',
  'CONFLICT_REGISTER',
  'PAST',
  'CLOSED',
  'CANCELLED',
  'BAD_DATE',
  'BAD_TIME',
  'UNKNOWN_PITCH',
  'NEEDS_PHONE',
];

export function refFor(rowNo, slotId) {
  const m = /^(.+)-(\d{4})-(\d{2})-(\d{2})-(\d{2})$/.exec(slotId);
  return `RG-${String(rowNo).padStart(4, '0')}-${m[2]}${m[3]}${m[4]}-${m[5]}`;
}

export function addDays(date, n) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function clean(value) {
  return String(value ?? '').trim();
}

function datesForRow(startDate, recurrence) {
  if (!recurrence) return [startDate];

  if (recurrence === 'BAD' || recurrence.until < startDate) {
    return [];
  }

  const dates = [];

  for (
    let date = startDate;
    date <= recurrence.until;
    date = addDays(date, 1)
  ) {
    if (recurrence.days.includes(weekdayOf(date))) {
      dates.push(date);
    }
  }

  return dates;
}

export function importRegister(db, csvText) {
  const rows = parseCsv(csvText).map((row) => ({
    ...row,
    rowNo: Number(row.row_no),
    enteredAt: clean(row.entered_at),
  }));

  rows.sort((a, b) =>
    a.enteredAt.localeCompare(b.enteredAt) || a.rowNo - b.rowNo
  );

  const report = [];

  db.exec('BEGIN');

  try {
    for (const row of rows) {
      const notes = clean(row.notes);

      // Rule 4.2: row-level checks.
      if (isCancelled(notes)) {
        report.push({
          rowNo: row.rowNo,
          slotId: '',
          outcome: 'CANCELLED',
          bookingRef: '',
          note: '',
        });
        continue;
      }

      const startDate = parseDate(row.date);
      const recurrence = parseRecurrence(notes);
      const dates = startDate
        ? datesForRow(startDate, recurrence)
        : [];

      if (!startDate || recurrence === 'BAD' || dates.length === 0) {
        report.push({
          rowNo: row.rowNo,
          slotId: '',
          outcome: 'BAD_DATE',
          bookingRef: '',
          note: '',
        });
        continue;
      }

      const hours = parseTimeRange(row.time);

      if (!hours) {
        report.push({
          rowNo: row.rowNo,
          slotId: '',
          outcome: 'BAD_TIME',
          bookingRef: '',
          note: '',
        });
        continue;
      }

      const pitchId = parsePitch(row.venue, row.court);
      const pitch = pitchId ? getPitch(pitchId) : null;

      if (!pitch) {
        report.push({
          rowNo: row.rowNo,
          slotId: '',
          outcome: 'UNKNOWN_PITCH',
          bookingRef: '',
          note: '',
        });
        continue;
      }

      const phone = normalisePhone(clean(row.phone));

      if (!phone) {
        report.push({
          rowNo: row.rowNo,
          slotId: '',
          outcome: 'NEEDS_PHONE',
          bookingRef: '',
          note: '',
        });
        continue;
      }

      const customerName = clean(row.customer) || '(no name)';
      const payment = parsePaid(row.paid);
      const repeating = recurrence !== null;
      let advanceRemaining = repeating ? 0 : payment.paise;

      // Rule 4.3: dates first, then hours.
      const slots = [];

      for (const date of dates) {
        for (const hour of hours) {
          slots.push({ date, hour });
        }
      }

      slots.sort((a, b) =>
        a.date.localeCompare(b.date) || a.hour - b.hour
      );

      for (const slot of slots) {
        const { date, hour } = slot;
        const slotId = makeSlotId(pitchId, date, hour);

        // Rule 4.3: past slots.
        if (date < GO_LIVE) {
          report.push({
            rowNo: row.rowNo,
            slotId,
            outcome: 'PAST',
            bookingRef: '',
            note: '',
          });
          continue;
        }

        // Rule 4.3: venue opening hours.
        const openHours = openHoursOf(pitch.venue, date);

        if (!openHours.includes(hour)) {
          report.push({
            rowNo: row.rowNo,
            slotId,
            outcome: 'CLOSED',
            bookingRef: '',
            note: '',
          });
          continue;
        }

        // Check whether this exact row imported the slot previously.
        const existing = db.prepare(
          `SELECT * FROM bookings
           WHERE slot_id = ? AND status = 'booked'`
        ).get(slotId);

        if (existing) {
          if (
            existing.source === 'register' &&
            Number(existing.register_row) === row.rowNo
          ) {
            report.push({
              rowNo: row.rowNo,
              slotId,
              outcome: 'IMPORTED',
              bookingRef: existing.ref,
              note: '',
            });
            continue;
          }

          // Same customer already has this slot.
          if (existing.phone === phone) {
            report.push({
              rowNo: row.rowNo,
              slotId,
              outcome: 'DUPLICATE',
              bookingRef: existing.ref,
              note: '',
            });
            continue;
          }

          // Website booking takes priority over register booking.
          if (existing.source === 'online') {
            report.push({
              rowNo: row.rowNo,
              slotId,
              outcome: 'CONFLICT_ONLINE',
              bookingRef: existing.ref,
              note: '',
            });
            continue;
          }

          report.push({
            rowNo: row.rowNo,
            slotId,
            outcome: 'CONFLICT_REGISTER',
            bookingRef: existing.ref,
            note: '',
          });
          continue;
        }

        // Create a new booking.
        const amountPaise = priceFor(pitchId, date, hour);

        let paidPaise = 0;

        if (!repeating) {
          if (payment.kind === 'full') {
            paidPaise = amountPaise;
          } else if (payment.kind === 'advance') {
            paidPaise = Math.min(advanceRemaining, amountPaise);
            advanceRemaining -= paidPaise;
          }
        }

        const bookingRef = refFor(row.rowNo, slotId);

        db.prepare(
          `INSERT INTO bookings (
            ref,
            slot_id,
            pitch_id,
            date,
            hour,
            customer_name,
            phone,
            amount_paise,
            paid_paise,
            source,
            register_row,
            status,
            created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'register', ?, 'booked', ?)`
        ).run(
          bookingRef,
          slotId,
          pitchId,
          date,
          hour,
          customerName,
          phone,
          amountPaise,
          paidPaise,
          row.rowNo,
          clock.now()
        );

        report.push({
          rowNo: row.rowNo,
          slotId,
          outcome: 'IMPORTED',
          bookingRef,
          note: '',
        });
      }
    }

    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

  // Report order is row number, not processing order.
  report.sort((a, b) => a.rowNo - b.rowNo);

  return report;
}
