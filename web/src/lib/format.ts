// All dates in the app are shown the same way, through these functions.

const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric" });
const timeFormat = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });

export const formatDate = (value: string | Date) => dateFormat.format(new Date(value));
export const formatDateTime = (value: string | Date) =>
  `${dateFormat.format(new Date(value))}, ${timeFormat.format(new Date(value))}`;

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;

// "in 21 days", "in 5 hours", "passed". `now` is the portal's time, not the computer's.
export function timeUntil(deadline: string, now: Date): string {
  const left = new Date(deadline).getTime() - now.getTime();
  if (left <= 0) return "passed";
  if (left >= 2 * DAY) return `in ${Math.floor(left / DAY)} days`;
  if (left >= DAY) return "in 1 day";
  if (left >= 2 * HOUR) return `in ${Math.floor(left / HOUR)} hours`;
  return "in less than 2 hours";
}

// The value format of an <input type="datetime-local">: "2027-01-11T17:00", in local time.
export function toLocalInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

// Money figures: always two to four decimals, with thousands separators.
const amountFormat = new Intl.NumberFormat("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 4 });
export const formatAmount = (value: number | null | undefined) =>
  value === null || value === undefined ? "Not given" : amountFormat.format(value);
