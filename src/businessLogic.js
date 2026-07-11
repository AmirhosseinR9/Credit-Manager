// =====================================================================
// BUSINESS LOGIC HELPERS
// Currency formatting, balance calculation, the FIFO-based color
// status used to flag how overdue a customer's oldest unpaid debt is,
// and search matching (name / full phone / phone suffix).
// =====================================================================

/**
 * Formats a number as currency text with 3-digit comma grouping,
 * e.g. 1234567 -> "1,234,567". Always uses Western digits/grouping
 * regardless of language, since this is what people expect to type
 * and read for money amounts on a numeric keypad.
 */
export function formatCurrency(value) {
  const num = Number(value);
  if (Number.isNaN(num)) return '0';
  const rounded = Math.round(num);
  return rounded.toLocaleString('en-US');
}

/**
 * Parses a formatted currency string back into a plain number.
 * Strips commas, spaces, and any non-digit characters except the
 * minus sign and decimal point.
 */
export function parseCurrencyInput(value) {
  if (typeof value !== 'string') return Number(value) || 0;
  const cleaned = value.replace(/[^\d.-]/g, '');
  const num = Number(cleaned);
  return Number.isNaN(num) ? 0 : num;
}

/**
 * Converts Persian/Arabic-Indic digits typed on a mobile keyboard
 * into standard Western digits so numeric parsing always works,
 * regardless of the user's keyboard language setting.
 */
export function normalizeDigits(value) {
  if (typeof value !== 'string') return value;
  const persianDigits = '۰۱۲۳۴۵۶۷۸۹';
  const arabicDigits = '٠١٢٣٤٥٦٧٨٩';
  let result = '';
  for (const ch of value) {
    const pIndex = persianDigits.indexOf(ch);
    const aIndex = arabicDigits.indexOf(ch);
    if (pIndex !== -1) {
      result += String(pIndex);
    } else if (aIndex !== -1) {
      result += String(aIndex);
    } else {
      result += ch;
    }
  }
  return result;
}

/**
 * Given a customer's full transaction list (debts and payments),
 * computes:
 *  - balance: total outstanding amount (debts minus payments)
 *  - oldestUnpaidDebtDate: the date of the oldest debt not yet fully
 *    covered by payments, walking debts oldest-first and consuming a
 *    shared "payment pool" against them (FIFO allocation).
 *  - lastDebtDate: the date of the most recent 'debt' transaction
 *    (null if the customer has no debts at all). Used for "newest /
 *    oldest debt" sorting on the home screen.
 *  - colorStatus: 'green' | 'yellow' | 'red' | 'none'
 *      green  -> oldest unpaid debt is younger than 7 days
 *      yellow -> oldest unpaid debt is 7 to 21 days old
 *      red    -> oldest unpaid debt is older than 21 days
 *      none   -> no outstanding debt at all (fully settled / no debts)
 */
export function calculateCustomerStatus(transactions) {
  const debts = transactions
    .filter((t) => t.type === 'debt')
    .slice()
    .sort((a, b) => new Date(a.date) - new Date(b.date) || new Date(a.created_at) - new Date(b.created_at));

  const totalPayments = transactions
    .filter((t) => t.type === 'payment')
    .reduce((sum, t) => sum + Number(t.amount), 0);

  const totalDebts = debts.reduce((sum, t) => sum + Number(t.amount), 0);
  const balance = totalDebts - totalPayments;

  let paymentPool = totalPayments;
  let oldestUnpaidDebtDate = null;

  for (const debt of debts) {
    const amount = Number(debt.amount);
    if (paymentPool >= amount) {
      paymentPool -= amount;
    } else {
      oldestUnpaidDebtDate = debt.date;
      break;
    }
  }

  const lastDebtDate = debts.length > 0 ? debts[debts.length - 1].date : null;

  let colorStatus = 'none';
  if (oldestUnpaidDebtDate) {
    const ageInDays = Math.floor(
      (Date.now() - new Date(oldestUnpaidDebtDate).getTime()) / (1000 * 60 * 60 * 24)
    );
    if (ageInDays < 7) {
      colorStatus = 'green';
    } else if (ageInDays <= 21) {
      colorStatus = 'yellow';
    } else {
      colorStatus = 'red';
    }
  }

  return {
    balance,
    oldestUnpaidDebtDate,
    lastDebtDate,
    colorStatus,
  };
}

/**
 * Maps a color status to the Tailwind classes used across the UI.
 * The Persian/English label itself is now resolved through the
 * translation dictionary (see i18n.js) rather than hardcoded here,
 * so this only returns style information plus a translation key.
 */
export function getStatusVisuals(colorStatus) {
  switch (colorStatus) {
    case 'green':
      return {
        labelKey: 'noDelay',
        dotClass: 'bg-emerald-500',
        badgeClass: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
        ringClass: 'ring-emerald-200',
      };
    case 'yellow':
      return {
        labelKey: 'mediumDelay',
        dotClass: 'bg-amber-500',
        badgeClass: 'bg-amber-50 text-amber-700 border border-amber-200',
        ringClass: 'ring-amber-200',
      };
    case 'red':
      return {
        labelKey: 'longDelay',
        dotClass: 'bg-rose-500',
        badgeClass: 'bg-rose-50 text-rose-700 border border-rose-200',
        ringClass: 'ring-rose-200',
      };
    default:
      return {
        labelKey: 'settled',
        dotClass: 'bg-slate-300',
        badgeClass: 'bg-slate-50 text-slate-500 border border-slate-200',
        ringClass: 'ring-slate-200',
      };
  }
}

/**
 * Formats an ISO date string (YYYY-MM-DD) into a display string.
 * - language 'fa' + calendar 'jalali'     -> Persian digits, Jalali calendar
 * - language 'fa' + calendar 'gregorian'  -> Persian digits, Gregorian calendar
 * - language 'en' + calendar 'jalali'     -> Western digits, Jalali calendar
 * - language 'en' + calendar 'gregorian'  -> Western digits, Gregorian calendar
 * This lets the two Settings toggles (language, date system) be
 * combined independently, as specified.
 */
export function formatDisplayDate(isoDateOrTimestamp, language = 'fa', calendar = 'jalali') {
  try {
    const d = new Date(isoDateOrTimestamp);
    const locale = language === 'en' ? 'en-US' : 'fa-IR';
    const localeWithCalendar =
      calendar === 'gregorian' ? `${locale}-u-ca-gregory` : `${locale}-u-ca-persian`;

    return new Intl.DateTimeFormat(localeWithCalendar, {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    }).format(d);
  } catch {
    return String(isoDateOrTimestamp);
  }
}

/**
 * Backwards-compatible alias kept for any external callers expecting
 * the original Jalali-only formatter.
 */
export function formatPersianDate(isoDateOrTimestamp) {
  return formatDisplayDate(isoDateOrTimestamp, 'fa', 'jalali');
}

/**
 * Returns how many whole days old a given date is, translated.
 */
export function daysAgoLabel(isoDate, t) {
  const ageInDays = Math.floor((Date.now() - new Date(isoDate).getTime()) / (1000 * 60 * 60 * 24));
  if (ageInDays <= 0) return t('today');
  if (ageInDays === 1) return t('yesterday');
  const num = t.language === 'en' ? String(ageInDays) : ageInDays.toLocaleString('fa-IR');
  return `${num} ${t('daysAgo')}`;
}

/**
 * Decides whether a customer matches a free-text search query.
 * Matches on:
 *  - any substring of the full name
 *  - any substring of the full phone number
 *  - the LAST FEW DIGITS of the phone number specifically — e.g.
 *    typing "6789" matches a customer whose phone ends in ...6789,
 *    even though "6789" is also just a substring match in most cases.
 *    This also handles the case where the query is longer than a
 *    plain substring match would conventionally expect, as long as
 *    it matches the tail of the number.
 */
export function customerMatchesSearch(customer, rawQuery) {
  const query = normalizeDigits(rawQuery || '').trim().toLowerCase();
  if (!query) return true;

  const name = (customer.full_name || '').toLowerCase();
  const phone = normalizeDigits(customer.phone || '');

  if (name.includes(query)) return true;
  if (phone.includes(query)) return true;

  // Phone suffix match: query is digits-only and matches the tail end
  // of the phone number (e.g. last 4, 5, 6+ digits).
  const isDigitsOnly = /^\d+$/.test(query);
  if (isDigitsOnly && query.length >= 3 && phone.endsWith(query)) {
    return true;
  }

  return false;
}

// ---------------------------------------------------------------------
// SORTING & FILTERING (home screen)
// ---------------------------------------------------------------------

/**
 * Sort option identifiers used by the home screen's sort menu, paired
 * with translation keys (see i18n.js) for their display labels.
 */
export const SORT_OPTIONS = [
  { id: 'newestDebt', labelKey: 'sortNewestDebt' },
  { id: 'oldestDebt', labelKey: 'sortOldestDebt' },
  { id: 'highestBalance', labelKey: 'sortHighestBalance' },
  { id: 'lowestBalance', labelKey: 'sortLowestBalance' },
];

/**
 * Color filter option identifiers used by the home screen's filter
 * menu. 'all' means no filtering.
 */
export const COLOR_FILTER_OPTIONS = [
  { id: 'all', labelKey: 'filterAll' },
  { id: 'green', labelKey: 'filterGreen' },
  { id: 'yellow', labelKey: 'filterYellow' },
  { id: 'red', labelKey: 'filterRed' },
];

/**
 * Sorts an already-enriched customer list (i.e. each customer object
 * already has .balance, .lastDebtDate, .colorStatus from
 * calculateCustomerStatus) according to one of SORT_OPTIONS.
 *
 * - 'newestDebt' / 'oldestDebt': order by lastDebtDate (the date of
 *   each customer's most recent debt transaction). Customers with no
 *   debts at all (lastDebtDate === null) always sort to the end,
 *   regardless of direction, since "no debt" isn't a meaningful point
 *   in a newest/oldest-debt ordering.
 * - 'highestBalance' / 'lowestBalance': order by balance. Note a
 *   "lowest balance" sort will surface fully-settled or
 *   negative-impossible-state customers first; balances are never
 *   negative in this app (enforced at transaction-entry time), so in
 *   practice the lowest value is 0.
 *
 * Defaults to the original red-first/highest-balance ordering when no
 * sortBy is given, to preserve existing behavior.
 */
export function sortCustomers(customers, sortBy) {
  const list = customers.slice();

  if (sortBy === 'newestDebt' || sortBy === 'oldestDebt') {
    const direction = sortBy === 'newestDebt' ? -1 : 1;
    return list.sort((a, b) => {
      if (!a.lastDebtDate && !b.lastDebtDate) return 0;
      if (!a.lastDebtDate) return 1;
      if (!b.lastDebtDate) return -1;
      return direction * (new Date(a.lastDebtDate) - new Date(b.lastDebtDate));
    });
  }

  if (sortBy === 'highestBalance') {
    return list.sort((a, b) => b.balance - a.balance);
  }

  if (sortBy === 'lowestBalance') {
    return list.sort((a, b) => a.balance - b.balance);
  }

  // Default: red (most overdue) first, then by highest balance —
  // matches the app's original default ordering.
  const statusPriority = { red: 0, yellow: 1, green: 2, none: 3 };
  return list.sort((a, b) => {
    const pa = statusPriority[a.colorStatus] ?? 4;
    const pb = statusPriority[b.colorStatus] ?? 4;
    if (pa !== pb) return pa - pb;
    return b.balance - a.balance;
  });
}

/**
 * Filters an enriched customer list down to a single status color.
 * colorFilter === 'all' (or falsy) returns the list unchanged.
 */
export function filterCustomersByColor(customers, colorFilter) {
  if (!colorFilter || colorFilter === 'all') return customers;
  return customers.filter((c) => c.colorStatus === colorFilter);
}
