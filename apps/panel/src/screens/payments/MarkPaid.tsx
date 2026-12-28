import type { ComponentType } from 'react';

import type { OrderView } from '../../api.js';

export interface MarkPaidProps {
  /** Paid or not, and in any status. The live alert of the change brings the new one. */
  order: OrderView;
}

/**
 * Chooses how it was paid and marks it, or says who did it, when and with what. The orders screen
 * shows it next to the receipt (F-25). M9.4 writes it; until then it shows nothing.
 */
export const MarkPaid: ComponentType<MarkPaidProps> = () => null;
