import { todayIso as isoIn } from '@offsite/shared';
import { config } from '../config.js';

/** Today in the company's calendar ("YYYY-MM-DD"), whatever time zone the server runs in. */
export const todayIso = () => isoIn(config.timeZone);

/** Today as the UTC midnight the database stores dates with. */
export const todayDate = () => new Date(`${todayIso()}T00:00:00.000Z`);
