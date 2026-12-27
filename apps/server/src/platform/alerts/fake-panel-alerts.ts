import type { RestaurantContext } from '../database/database.js';
import { type PanelAlert, PanelAlerts, type PanelAlertSignal } from './panel-alerts.js';

/** Keeps what was published. It does not know if the transaction ended up undone. */
export class FakePanelAlerts extends PanelAlerts {
  readonly published: PanelAlertSignal[] = [];

  publish({ restaurantId }: RestaurantContext, alert: PanelAlert): Promise<void> {
    this.published.push({ restaurantId, alert });
    return Promise.resolve();
  }
}
