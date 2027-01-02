/** What the server says to the administration, by type (D-140). */
import type { AdminView, BusinessesMonth } from '../../../server/src/admin/api.js';
import { callApi, signOut } from '../shell/http.js';
import type { Credentials } from '../shell/SignIn.js';

export type { AdminView, BusinessesMonth, BusinessMetrics } from '../../../server/src/admin/api.js';

const ADMIN_API = '/api/admin/';

export const readSession = async () =>
  (await callApi('GET', 'session', undefined, ADMIN_API)) as AdminView;

export const openSession = async (credentials: Credentials) =>
  (await callApi('POST', 'session', credentials, ADMIN_API)) as AdminView;

export const closeSession = () => signOut(ADMIN_API);

/** Without a month, the current one. */
export const readBusinesses = async (month: string | null) =>
  (await callApi(
    'GET',
    month === null ? 'businesses' : `businesses?month=${month}`,
    undefined,
    ADMIN_API,
  )) as BusinessesMonth;

export { formatPesos } from '../../../server/src/platform/text/pesos.js';
