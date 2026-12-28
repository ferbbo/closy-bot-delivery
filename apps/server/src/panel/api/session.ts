import type { StaffRole } from '../../platform/database/generated/enums.js';

/**
 * This folder is what the API and the web of the panel tell each other. The web imports its types,
 * so nothing here may import the database, NestJS or Node.
 */

/** Who is using the panel. */
export interface StaffView {
  staffUserId: string;
  name: string;
  role: StaffRole;
  restaurantName: string;
}
