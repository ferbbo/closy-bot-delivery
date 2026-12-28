import { z } from 'zod';

import type { RestaurantContext } from '../database/database.js';
import { type PanelAlert, panelAlertSchema } from './panel-alert.js';

export { type PanelAlert, panelAlertSchema };

/** What travels from one process to the other. */
export const panelAlertSignalSchema = z.object({
  restaurantId: z.guid(),
  alert: panelAlertSchema,
});

export type PanelAlertSignal = z.infer<typeof panelAlertSignalSchema>;

export const PANEL_ALERTS_CHANNEL = 'panel_alerts';

export abstract class PanelAlerts {
  /** It arrives when the transaction of the context commits. If it is undone, it never does. */
  abstract publish(context: RestaurantContext, alert: PanelAlert): Promise<void>;
}
