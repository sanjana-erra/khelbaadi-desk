
// Front-desk day sheet.
import { formatHour, formatRupees } from './format.js';

const $ = (id) => document.getElementById(id);

const els = {
  pick: $('pick'),
  venue: $('venue'),
  date: $('date'),
  print: $('print'),
  title: $('title'),
  status: $('status'),
  totals: $('totals'),
  thead: document.querySelector('#sheet thead'),
  tbody: document.querySelector('#sheet tbody'),
  payDialog: $('pay-dialog'),
  payForm: $('pay-form'),
  paySummary: $('pay-summary'),
  payAmount: $('pay-amount'),
  payError: $('pay-error'),
  payCancel: $('pay-cancel'),
};

let paying = null;

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: body === undefined
      ? {}
      : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  const text = await res.text();
  const data = text ? JSON.parse(text) : null;

  if (!res.ok) {
    throw new Error(data?.error?.message || `Request failed (${res.status})`);
  }

  return data;
}

const el = (tag, attrs = {}, ...children) => {
  const node = document.createElement(tag);

  for (const [key, value] of Object.entries(attrs)) {
    if (key === 'class') node.className = value;
    else if (key.toLowerCase().startsWith('on')) {
  node.addEventListener(key.slice(2).toLowerCase(), value);

    } else {
      node.setAttribute(key, value);
    }
  }

  for (const child of children) {
    if (child !== null && child !== undefined) node.append(child);
  }

  return node;
};

// Display the six daily totals.
function renderTotals(t) {
  const items = [
    ['Bookings', t.bookings],
    ['Arrived', t.arrived],
    ['No-show', t.noShow],
    ['Booking value', formatRupees(t.amountPaise)],
    ['Paid', formatRupees(t.paidPaise)],
    ['Still due', formatRupees(t.duePaise)],
  ];

  els.totals.replaceChildren(
    ...items.map(([label, value]) =>
      el('div', { class: 'total' },
        el('span', {}, label),
        el('strong', {}, String(value)),
      ),
    ),
  );
}

// Display one booking.
function bookingCell(b) {
  const details = el('div', { class: 'booking' },
    el('strong', {}, b.name),
    el('small', {}, `Phone ending ${b.phoneLast4}`),
    el('span', { class: 'badge' }, b.source),
    el('span', {}, `Amount: ${formatRupees(b.amountPaise)}`),
    el('span', {}, `Paid: ${formatRupees(b.paidPaise)}`),
    el('strong', {}, `Due: ${formatRupees(b.duePaise)}`),
  );

  const state = b.checkin
    ? (b.checkin === 'arrived' ? 'Arrived' : 'No-show')
    : 'Not checked in';

  details.append(el('span', { class: 'checkin-state' }, state));

  const actions = el('div', { class: 'actions' });

  if (!b.checkin) {
    actions.append(
      el('button', {
        type: 'button',
        onClick: () => checkin(b, 'arrived'),
      }, 'Arrived'),
      el('button', {
        type: 'button',
        onClick: () => checkin(b, 'no_show'),
      }, 'No-show'),
    );
  } else {
    actions.append(
      el('button', {
        type: 'button',
        onClick: () => checkin(b, null),
      }, 'Undo'),
    );
  }

  if (b.duePaise > 0) {
    actions.append(
      el('button', {
        type: 'button',
        onClick: () => openPayment(b),
      }, 'Take payment'),
    );
  }

  details.append(actions);
  return el('td', {}, details);
}

// Draw the complete day sheet.
function renderSheet(day) {
  const date = day.date || els.date.value;

  els.title.textContent =
    `${day.venue.name} - ${day.weekday} ${date}`;

  renderTotals(day.totals);

  els.thead.replaceChildren();
  els.tbody.replaceChildren();

  const header = el('tr', {},
    el('th', {}, 'Time'),
    ...day.pitches.map((pitch) =>
      el('th', {}, pitch.name || pitch.label || pitch.id),
    ),
  );

  els.thead.append(header);

  if (day.closed) {
    els.status.textContent = 'This venue is closed on the selected date.';
    els.tbody.append(
      el('tr', {},
        el('td', {
          colspan: String(day.pitches.length + 1),
        }, 'No bookings — venue closed.'),
      ),
    );
    return;
  }

  for (const row of day.rows) {
    const cells = row.cells.map((booking) => {
      if (!booking) {
        return el('td', { class: 'free' }, 'Free');
      }
      return bookingCell(booking);
    });

    els.tbody.append(
      el('tr', {},
        el('th', {}, formatHour(row.start)),
        ...cells,
      ),
    );
  }

  els.status.textContent = 'Day sheet loaded successfully.';
}

// Load the selected venue and date.
async function loadDay() {
  const params = new URLSearchParams({
    venue: els.venue.value,
    date: els.date.value,
  });

  history.replaceState(null, '', `?${params}`);
  els.status.textContent = 'Loading...';

  try {
    const day = await api('GET', `/api/desk/day?${params}`);
    renderSheet(day);
  } catch (err) {
    els.status.textContent = err.message;
    els.thead.replaceChildren();
    els.tbody.replaceChildren();
    els.totals.replaceChildren();
  }
}

// Update check-in status.
async function checkin(b, status) {
  els.status.textContent = 'Updating check-in...';

  try {
    await api(
      'POST',
      `/api/desk/bookings/${b.id}/checkin`,
      { status },
    );

    await loadDay();
  } catch (err) {
    els.status.textContent = err.message;
  }
}

// Open the payment dialog.
function openPayment(b) {
  paying = b;

  els.paySummary.textContent =
    `${b.name} — Remaining due: ${formatRupees(b.duePaise)}`;

  els.payAmount.value = String(Math.ceil(b.duePaise / 100));
  els.payError.textContent = '';

  els.payDialog.showModal();
}

// Save payment.
els.payForm.addEventListener('submit', async (event) => {
  event.preventDefault();

  if (!paying) return;

  const rupees = Number(els.payAmount.value);
  const method = els.payForm.querySelector(
    'input[name="method"]:checked',
  )?.value;

  if (!Number.isSafeInteger(rupees) || rupees <= 0) {
    els.payError.textContent = 'Enter a valid positive whole amount.';
    return;
  }

  try {
    await api(
      'POST',
      `/api/desk/bookings/${paying.id}/payments`,
      {
        amountPaise: rupees * 100,
        method,
      },
    );

    els.payDialog.close();
    paying = null;
    await loadDay();
  } catch (err) {
    els.payError.textContent = err.message;
  }
});

els.payCancel.addEventListener('click', () => {
  els.payDialog.close();
  paying = null;
});

els.pick.addEventListener('submit', (event) => {
  event.preventDefault();
  loadDay();
});

els.print.addEventListener('click', () => window.print());

// Load venues and the selected date.
const { venues } = await api('GET', '/api/venues');

for (const venue of venues) {
  els.venue.append(
    el('option', { value: venue.id }, venue.name),
  );
}

const params = new URLSearchParams(location.search);

els.venue.value = params.get('venue') || 'VN';
els.date.value =
  params.get('date') ||
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
  }).format(new Date());

await loadDay();
