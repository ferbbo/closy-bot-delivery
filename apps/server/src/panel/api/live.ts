import type { PanelAlert } from '../../platform/alerts/panel-alert.js';

export type LiveEvent =
  /**
   * Read everything again: it is the first event, and it comes back whenever an alert may have been
   * lost. An alert is only a hurry to read; the truth is always in the API (D-15).
   */
  { kind: 'resync' } | { kind: 'alert'; alert: PanelAlert };
