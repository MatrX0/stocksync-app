const MINUS = '−';

/** `+12`, `−5` (true minus sign, so digits align in mono). */
export function formatDelta(delta: number): string {
  if (delta > 0) return `+${delta}`;
  if (delta < 0) return `${MINUS}${Math.abs(delta)}`;
  return '0';
}

/** Stock counts can be negative (flagged for audit); render with a true minus sign. */
export function formatCount(value: number): string {
  return value < 0 ? `${MINUS}${Math.abs(value)}` : String(value);
}

export function formatRate(perDay: number): string {
  if (perDay === 0) return '0/day';
  return `${MINUS}${perDay < 10 ? perDay.toFixed(1) : Math.round(perDay)}/day`;
}

const pad = (value: number) => String(value).padStart(2, '0');

/** `14:05` */
export function formatClock(epochMs: number): string {
  const date = new Date(epochMs);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Relative time without Intl.RelativeTimeFormat (not available on every Hermes build). */
export function formatRelative(epochMs: number, now: number): string {
  const seconds = Math.round((now - epochMs) / 1000);
  if (seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return `yesterday ${formatClock(epochMs)}`;
  if (days < 7) return `${days} days ago`;
  const date = new Date(epochMs);
  return `${date.getDate()} ${MONTHS[date.getMonth()]}`;
}

export function formatDaysOfCover(days: number | null): string {
  if (days === null) return 'No recent outflow';
  if (days < 1) return 'Runs out today';
  if (days < 1.5) return 'About 1 day left';
  return `About ${Math.round(days)} days left`;
}

export function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}
