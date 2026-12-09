const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  timeZone: 'UTC',
});

export function formatDate(date: Date): string {
  return dateFormat.format(date);
}

export function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function yearOf(date: Date): string {
  return isoDate(date).slice(0, 4);
}

export function monthDay(date: Date): string {
  return isoDate(date).slice(5);
}
