// The front-desk day sheet, check-in and desk payments.
import { ApiError } from './http.js';
import { istMs, istParts, isValidDate, weekdayOf } from './ist.js';
import { getVenue, openHoursOf } from './venues.js';

function invalidInput(message = 'Invalid input.') {
  return new ApiError(400, 'INVALID_INPUT', message);
}

function getBooking(db, id) {
  if (!/^\d+$/.test(String(id))) return null;
  return db.prepare('SELECT * FROM bookings WHERE id = ?').get(Number(id)) ?? null;
}

function bookingView(row) {
  return {
    id: row.id,
    ref: row.ref,
    slotId: row.slot_id,
    start: `${String(row.hour).padStart(2, '0')}:00`,
    name: row.customer_name,
    phoneLast4: row.phone.slice(-4),
    source: row.source,
    amountPaise: row.amount_paise,
    paidPaise: row.paid_paise,
    duePaise: row.amount_paise - row.paid_paise,
    checkin: row.checkin ?? null,
  };
}

/** Rule D2: what the desk may see about one booking. */
export { bookingView };

/** Rules D1 and D3: day sheet and totals. */
export function daySheet(db, venueId, date) {
  const venue = getVenue(venueId);

  if (!venue) {
    throw new ApiError(404, 'NO_SUCH_VENUE', 'Venue not found.');
  }

  if (!isValidDate(date)) {
    throw invalidInput('A valid date in YYYY-MM-DD format is required.');
  }

  const weekday = weekdayOf(date);
  const hours = openHoursOf(venue, date);
  const pitches = venue.pitches;

  const emptyTotals = {
    bookings: 0,
    arrived: 0,
    noShow: 0,
    amountPaise: 0,
    paidPaise: 0,
    duePaise: 0,
  };

  if (hours.length === 0) {
    return {
      venue: { id: venue.id, name: venue.name },
      weekday,
      closed: true,
      pitches,
      rows: [],
      totals: emptyTotals,
    };
  }

  const bookings = db.prepare(`
    SELECT *
    FROM bookings
    WHERE date = ? AND status = 'booked'
    ORDER BY hour, pitch_id
  `).all(date);

  const bookingBySlot = new Map(
    bookings.map((booking) => [
      `${booking.pitch_id}:${booking.hour}`,
      booking,
    ]),
  );

  const totals = { ...emptyTotals };

  const rows = hours.map((hour) => {
    const cells = pitches.map((pitch) => {
      const booking = bookingBySlot.get(`${pitch.id}:${hour}`);

      if (!booking) return null;

      const view = bookingView(booking);

      totals.bookings += 1;
      if (view.checkin === 'arrived') totals.arrived += 1;
      if (view.checkin === 'no_show') totals.noShow += 1;

      totals.amountPaise += view.amountPaise;
      totals.paidPaise += view.paidPaise;
      totals.duePaise += view.duePaise;

      return view;
    });

    return {
      start: `${String(hour).padStart(2, '0')}:00`,
      end: `${String(hour + 1).padStart(2, '0')}:00`,
      cells,
    };
  });

  return {
    venue: { id: venue.id, name: venue.name },
    weekday,
    closed: false,
    pitches,
    rows,
    totals,
  };
}

/** Rule D4: update booking check-in status. */
export function setCheckin(db, id, body, now) {
  const status = body?.status;

  if (status !== null && status !== 'arrived' && status !== 'no_show') {
    throw invalidInput('Status must be arrived, no_show or null.');
  }

  const booking = getBooking(db, id);

  if (!booking) {
    throw new ApiError(404, 'NO_SUCH_BOOKING', 'Booking not found.');
  }

  if (booking.status === 'cancelled') {
    throw new ApiError(409, 'CANCELLED', 'This booking is cancelled.');
  }

  const current = istParts(now);

  if (current.date > booking.date) {
    throw new ApiError(422, 'DAY_CLOSED', 'This booking day has ended.');
  }

  if (status === 'arrived') {
    const earliest = istMs(booking.date, booking.hour) - 30 * 60 * 1000;

    if (now < earliest) {
      throw new ApiError(422, 'TOO_EARLY', 'It is too early to mark this booking as arrived.');
    }
  }

  if (status === 'no_show') {
    const earliest = istMs(booking.date, booking.hour) + 15 * 60 * 1000;

    if (now < earliest) {
      throw new ApiError(422, 'TOO_EARLY', 'It is too early to mark this booking as no-show.');
    }
  }

  db.prepare(`
    UPDATE bookings
    SET checkin = ?, checkin_at = ?
    WHERE id = ?
  `).run(status, status === null ? null : now, booking.id);

  return bookingView(
    db.prepare('SELECT * FROM bookings WHERE id = ?').get(booking.id),
  );
}

/** Rule D5: record a cash or UPI payment. */
export function addPayment(db, id, body, now) {
  const amountPaise = body?.amountPaise;
  const method = body?.method;

  if (
    !Number.isSafeInteger(amountPaise) ||
    amountPaise <= 0 ||
    !['cash', 'upi'].includes(method)
  ) {
    throw invalidInput('A positive whole-number amount and cash or upi method are required.');
  }

  const booking = getBooking(db, id);

  if (!booking) {
    throw new ApiError(404, 'NO_SUCH_BOOKING', 'Booking not found.');
  }

  if (booking.status === 'cancelled') {
    throw new ApiError(409, 'CANCELLED', 'This booking is cancelled.');
  }

  if (booking.paid_paise + amountPaise > booking.amount_paise) {
    throw new ApiError(422, 'OVERPAY', 'Payment would exceed the booking amount.');
  }

  db.exec('BEGIN');

  try {
    db.prepare(`
      INSERT INTO desk_payments (booking_id, amount_paise, method, created_at)
      VALUES (?, ?, ?, ?)
    `).run(booking.id, amountPaise, method, now);

    db.prepare(`
      UPDATE bookings
      SET paid_paise = paid_paise + ?
      WHERE id = ?
    `).run(amountPaise, booking.id);

    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

  return bookingView(
    db.prepare('SELECT * FROM bookings WHERE id = ?').get(booking.id),
  );
}