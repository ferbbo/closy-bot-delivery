/** What the server says, by type. It is the only file of the web that reaches into the server. */
export type { LiveEvent } from '../../server/src/panel/api/live.js';
export type {
  OrderConflict,
  OrderItemView,
  OrderView,
  PaymentView,
} from '../../server/src/panel/api/orders.js';
export type { StaffView } from '../../server/src/panel/api/session.js';
export type { EscalationReason } from '../../server/src/modules/escalation/escalation-reason.js';
export type {
  OrderStatus,
  OutboxStatus,
  PaymentMethod,
} from '../../server/src/platform/database/generated/enums.js';

export { formatPesos } from '../../server/src/platform/text/pesos.js';
