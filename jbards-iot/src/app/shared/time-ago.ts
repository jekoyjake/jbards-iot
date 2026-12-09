import { Pipe, PipeTransform } from '@angular/core';

const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });

/** "12 seconds ago" style timestamps. Impure so it refreshes with live data. */
@Pipe({ name: 'timeAgo', pure: false })
export class TimeAgoPipe implements PipeTransform {
  transform(v: string | null | undefined): string {
    if (!v) return 'never';
    const s = Math.round((Date.parse(v) - Date.now()) / 1000);
    const a = Math.abs(s);
    if (a < 5) return 'just now';
    if (a < 60) return rtf.format(s, 'second');
    if (a < 3600) return rtf.format(Math.round(s / 60), 'minute');
    if (a < 86400) return rtf.format(Math.round(s / 3600), 'hour');
    return rtf.format(Math.round(s / 86400), 'day');
  }
}
