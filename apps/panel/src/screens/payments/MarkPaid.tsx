import { useState } from 'react';

import type { OrderView } from '../../api.js';
import { Button } from '../../components/ui/button.js';
import { PaidDialog } from './PaidDialog.js';
import { paidLineOf } from './paid-line.js';

export interface MarkPaidProps {
  /** Paid or not, and in any status. The live alert of the change brings the new one. */
  order: OrderView;
}

/**
 * Chooses how it was paid and marks it, or says who did it, when and with what. The orders screen
 * shows it next to the receipt (F-25).
 */
export function MarkPaid({ order }: MarkPaidProps) {
  const [isOpen, setIsOpen] = useState(false);
  // What the API answered, until the alert brings it. Nothing that is paid stops being it.
  const [answer, setAnswer] = useState<OrderView | null>(null);
  const known = order.payment.status !== 'paid' && answer?.id === order.id ? answer : order;
  const paidLine = paidLineOf(known);

  return (
    <>
      {paidLine !== null ? (
        <p>{paidLine}</p>
      ) : (
        <Button
          type="button"
          variant="outline"
          className="w-full"
          onClick={() => {
            setIsOpen(true);
          }}
        >
          Marcar pagado
        </Button>
      )}
      {isOpen && (
        <PaidDialog
          order={order}
          onAnswer={(paid) => {
            setAnswer(paid ?? answer);
          }}
          onClose={() => {
            setIsOpen(false);
          }}
        />
      )}
    </>
  );
}
