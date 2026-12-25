/** Where the companies using Offsite work. "Today" is always today here. */
export const APP_TIME_ZONE = 'Asia/Kolkata';

/** Today ("YYYY-MM-DD") in a time zone. */
export function todayIso(timeZone = APP_TIME_ZONE, now = new Date()) {
  // en-CA writes dates as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
