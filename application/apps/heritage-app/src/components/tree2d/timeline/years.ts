/* Heritage. AGPL-3.0-only. */
const months = new Map<string, number>();
[
  'JAN JANUARY JANVIER', 'FEB FEBRUARY FÉVRIER', 'MAR MARCH MARS', 'APR APRIL AVRIL',
  'MAY MAI', 'JUN JUNE JUIN', 'JUL JULY JUILLET', 'AUG AUGUST AOÛT', 'SEP SEPT SEPTEMBER SEPTEMBRE',
  'OCT OCTOBER OCTOBRE', 'NOV NOVEMBER NOVEMBRE', 'DEC DECEMBER DÉCEMBRE',
].forEach((labels, i) => labels.split(' ').forEach(label => months.set(label, i + 1)));

function point(raw: string) {
  const iso = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(raw);
  const first = /^(?:(?:(\d{1,2}) )?(\p{L}+)\.? )?(\d{3,4})$/u.exec(raw);
  const last = /^(\p{L}+)\.? (\d{1,2}),? (\d{4})$/u.exec(raw);
  const year = Number(first?.[3] ?? last?.[3] ?? iso?.[1]);
  const label = first?.[2] ?? last?.[1];
  const month = label ? months.get(label) : Number(iso?.[2] ?? 0);
  const dayText = first?.[1] ?? last?.[2] ?? iso?.[3];
  const day = Number(dayText ?? 0);
  if (!year || month == null || ((label || iso) && (!month || month > 12)) ||
      (dayText && (!day || day > [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]))) return;
  return { year, order: year * 10000 + month * 100 + day, month, day };
}

// Review flags require one unqualified date. Keep range and estimate
// interpretation separate from the timeline's broader browsing semantics.
export function exactDate(value: string | null) {
  return point(value?.trim().toUpperCase().replace(/\s+/g, ' ') ?? '');
}

export function exactYear(value: string | null) {
  return exactDate(value)?.year;
}

// Use recorded years as finding aids. A bound (BEF/AFT) is a reference
// year, never an assertion that the event happened in that year. Do not
// invent dates for free text, calendar escapes, or contradictory ranges.
export function period(value: string | null) {
  const raw = value?.trim().toUpperCase().replace(/\s+/g, ' ');
  if (!raw) return;
  const span = /^BET (.+) AND (.+)$/.exec(raw) ?? /^FROM (.+) TO (.+)$/.exec(raw);
  const first = point(span ? span[1] : raw.replace(/^(ABT|CIR|CAL|EST|BEF|AFT|FROM|TO) /, ''));
  const last = span ? point(span[2]) : first;
  if (!first || !last || last.year < first.year) return;
  if (last.year === first.year && first.month && last.month && (last.month < first.month ||
      (last.month === first.month && last.day && last.day < first.day))) return;
  return { from: first.year, to: last.year, order: first.order };
}

export type Period = ReturnType<typeof period>;

export function overlaps(range: Period, from: string, to: string) {
  if (!from && !to) return true;
  return !!range && (!from || range.to >= +from) && (!to || range.from <= +to);
}

// Split the currently visible years into at most eight selectable intervals.
// A multi-year record counts once in each intersecting interval, and once
// in the results list regardless of how many intervals it crosses.
export function intervals(rows: { period: Period }[], from: string, to: string, columns: number) {
  let start = Infinity, end = -Infinity;
  for (const row of rows) if (row.period) {
    start = Math.min(start, row.period.from);
    end = Math.max(end, row.period.to);
  }
  start = Math.max(start, +from);
  end = Math.min(end, +to || Infinity);
  if (end <= start) return [];
  const step = Math.ceil((end - start + 1) / columns);
  const buckets = [];
  for (let year = start; year <= end; year += step) {
    const until = Math.min(end, year + step - 1);
    let count = 0;
    for (const row of rows) if (row.period && row.period.from <= until && row.period.to >= year) count++;
    buckets.push({ from: String(year), to: String(until), count });
  }
  return buckets;
}
