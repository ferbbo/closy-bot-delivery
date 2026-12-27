import type { RestaurantContext } from '../database/database.js';
import {
  PANEL_ALERTS_CHANNEL,
  type PanelAlert,
  PanelAlerts,
  type PanelAlertSignal,
} from './panel-alerts.js';

export class PostgresPanelAlerts extends PanelAlerts {
  async publish({ tx, restaurantId }: RestaurantContext, alert: PanelAlert): Promise<void> {
    const signal: PanelAlertSignal = { restaurantId, alert };
    await tx.$executeRaw`SELECT pg_notify(${PANEL_ALERTS_CHANNEL}, ${JSON.stringify(signal)})`;
  }
}
