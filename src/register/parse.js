// Reading the messy cells of the desk register. Rules: docs/register-import-rules.md, section 3.
// Every function returns null (or false) when the text cannot be read. None of them throw.
// The examples in test/parse.test.js show exactly what each function must return.
export { normalisePhone } from '../phone.js';

/**
 * Rule 3.1. Returns 'YYYY-MM-DD' or null.
 * '19/12/2026', '19/12/26', '19-12-2026', '2026-12-19', '19 Dec', 'Dec 19', '19-Dec-26' -> '2026-12-19'
 * The day always comes first in number dates. No year: December is 2026, January is 2027.
 */
export function parseDate(text) {
  if (!text) return null;

  const value = String(text).trim().toLowerCase();

  let day, month, year;

  const months = {
    jan: 1, january: 1,
    feb: 2, february: 2,
    mar: 3, march: 3,
    apr: 4, april: 4,
    may: 5,
    jun: 6, june: 6,
    jul: 7, july: 7,
    aug: 8, august: 8,
    sep: 9, sept: 9, september: 9,
    oct: 10, october: 10,
    nov: 11, november: 11,
    dec: 12, december: 12
  };

  let match;

  if ((match = value.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) {
    year = Number(match[1]);
    month = Number(match[2]);
    day = Number(match[3]);
  } else if ((match = value.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/))) {
    day = Number(match[1]);
    month = Number(match[2]);
    year = Number(match[3]);
  } else if ((match = value.match(/^(\d{1,2})[\s-]+([a-z]+)(?:[\s-]+(\d{2,4}))?$/))) {
    day = Number(match[1]);
    month = months[match[2]];
    year = match[3] ? Number(match[3]) : null;
  } else if ((match = value.match(/^([a-z]+)[\s-]+(\d{1,2})(?:[\s-]+(\d{2,4}))?$/))) {
    month = months[match[1]];
    day = Number(match[2]);
    year = match[3] ? Number(match[3]) : null;
  } else {
    return null;
  }

  if (!month) return null;

  if (year === null) {
    if (month === 12) year = 2026;
    else if (month === 1) year = 2027;
    else return null;
  } else if (year < 100) {
    year += 2000;
  }

  const date = new Date(Date.UTC(year, month - 1, day));

  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }

  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Rule 3.2. Returns the start hours of the one-hour slots, or null.
 * '6-7 pm' -> [18], '7 to 9 PM' -> [19, 20], '11pm-12am' -> [23], '18:00-20:00' -> [18, 19],
 * '7-8' -> [7] (no am/pm means the 24-hour clock), '6 pm' -> [18] (one hour).
 */
export function parseTimeRange(text) {
  if (!text || !String(text).trim()) return null;

  let value = String(text).trim().toLowerCase();

  value = value.replace(/noon/g, 'pm');
  value = value.replace(/[–—]/g, '-');
  value = value.replace(/\s+to\s+/g, '-');

  const pattern = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?(?:\s*-\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?)?$/;

  const match = value.match(pattern);
  if (!match) return null;

  let startHour = Number(match[1]);
  const startMinutes = Number(match[2] || 0);
  let startPeriod = match[3];

  let endHour = match[4] ? Number(match[4]) : startHour + 1;
  const endMinutes = Number(match[5] || 0);
  let endPeriod = match[6];

  if (startMinutes !== 0 || endMinutes !== 0) return null;

  if (!match[4]) {
    if (startPeriod) {
      if (startHour < 1 || startHour > 12) return null;
      startHour = startHour % 12 + (startPeriod === 'pm' ? 12 : 0);
    }
    if (startHour > 23) return null;
    return [startHour];
  }

  if (!startPeriod && !endPeriod) {
    if (startHour > 23 || endHour > 24) return null;
  } else {
    if (!startPeriod && endPeriod) {
      startPeriod = endPeriod;
      let candidate = startHour % 12 + (startPeriod === 'pm' ? 12 : 0);
      let endCandidate = endHour % 12 + (endPeriod === 'pm' ? 12 : 0);

if (endHour === 12 && endPeriod === 'am') {
  endCandidate = 24;
}

if (candidate >= endCandidate) {
        startPeriod = startPeriod === 'pm' ? 'am' : 'pm';
      }
    }

    if (!startPeriod) startPeriod = endPeriod;

    if (!endPeriod) endPeriod = startPeriod;

    if (startHour < 1 || startHour > 12 || endHour < 1 || endHour > 12) {
      return null;
    }

    startHour = startHour % 12 + (startPeriod === 'pm' ? 12 : 0);
    endHour = endHour % 12 + (endPeriod === 'pm' ? 12 : 0);

    if (endHour === 0 && endPeriod === 'am') endHour = 24;
  }

  if (endHour <= startHour || endHour > 24 || endHour - startHour > 3) {
    return null;
  }

  return Array.from(
    { length: endHour - startHour },
    (_, index) => startHour + index
  );
}
/** Rule 3.3. ('Vijay Nagar', 'box-1') -> 'VN-C1'. Null for an unknown venue or court. */
export function parsePitch(venueText, courtText) {
  const clean = (value) =>
    String(value || '')
      .toLowerCase()
      .replace(/[\s.\-_]/g, '');

  const venue = clean(venueText);
  const court = clean(courtText);

  if (venue === 'vn' || venue === 'vijaynagar') {
    if (['box1', 'b1', 'c1', 'cricket1', 'cricketbox1'].includes(court)) {
      return 'VN-C1';
    }

    if (['box2', 'b2', 'c2', 'cricket2', 'cricketbox2'].includes(court)) {
      return 'VN-C2';
    }

    return null;
  }

  if (venue === 'rau') {
    if (['cricket', 'box', 'c1', 'cricketbox', 'boxcricket'].includes(court)) {
      return 'RAU-C1';
    }

    if (['football', 'fb', 'futsal', '5s', '5aside', 'f1'].includes(court)) {
      return 'RAU-F1';
    }

    return null;
  }

  if (venue === 'pl' || venue === 'palasia') {
    if (['', 'rooftop', 'terrace', 'football', 'f1', 'fb'].includes(court)) {
      return 'PL-F1';
    }

    return null;
  }

  return null;
}

/** Rule 3.5. True for 'cancelled', 'CXL', 'shifted to 24 Dec'. False for 'shifted from 19th'. */
export function isCancelled(notes) {
  const value = String(notes || '').toLowerCase();

  return /\bcancel\w*\b/.test(value) ||
         /\bcxl\b/.test(value) ||
         /\bshifted\s+to\b/.test(value);
}

/**
 * Rule 3.6. 'every Tue & Thu till 28 Jan' -> { days: ['Tue', 'Thu'], until: '2027-01-28' }.
 * null when the note has no every/weekly phrase; the text 'BAD' when it has one that cannot be read.
 */
export function parseRecurrence(notes) {
  const value = String(notes || '').trim();

  if (!/\b(every|weekly)\b/i.test(value)) {
    return null;
  }

  const match = value.match(
    /\b(?:every|weekly)\s+(.+?)\s+till\s+(.+?)(?:$|[.;])/i
  );

  if (!match) return 'BAD';

  const dayText = match[1].trim();
  const dateText = match[2].trim();

  const dayMap = {
    mon: 'Mon',
    tue: 'Tue',
    tues: 'Tue',
    wed: 'Wed',
    thu: 'Thu',
    thur: 'Thu',
    thurs: 'Thu',
    fri: 'Fri',
    sat: 'Sat',
    sun: 'Sun'
  };

  const parts = dayText.split(/[\s,&/]+|and/i).filter(Boolean);
  const days = [];

  for (const part of parts) {
    const key = part.toLowerCase();

    if (!dayMap[key]) return 'BAD';

    if (!days.includes(dayMap[key])) {
      days.push(dayMap[key]);
    }
  }

  const until = parseDate(dateText);

  if (days.length === 0 || !until) return 'BAD';

  return { days, until };
}

/**
 * Rule 3.7. Returns { kind: 'full' | 'advance' | 'none', paise }.
 * 'Y', 'paid', 'PAID (UPI)' -> full; 'adv 500', '₹300 adv' -> advance (50000 / 30000 paise); anything else -> none.
 */
export function parsePaid(text) {
  const value = String(text || '').trim().toLowerCase();

  // No payment
  if (
    !value ||
    ['n', 'no', 'pending', 'not paid', 'unpaid', '-'].includes(value)
  ) {
    return { kind: 'none', paise: 0 };
  }

  // Advance payment
  const amountMatch = value.match(
    /(?:adv(?:ance)?\s*(?:rs\.?\s*|₹\s*)?([\d,]+)|(?:rs\.?\s*|₹\s*)([\d,]+)\s*adv(?:ance)?)/i
  );

  if (amountMatch) {
    const amount = Number(
      (amountMatch[1] || amountMatch[2]).replace(/,/g, '')
    );

    return {
      kind: 'advance',
      paise: amount * 100
    };
  }

  // Full payment
  if (/^(y|yes|paid|full|done)\b/i.test(value)) {
    return { kind: 'full', paise: 0 };
  }

  return { kind: 'none', paise: 0 };
}
