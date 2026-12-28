import type {
  OrderStatus,
  PaymentMethod,
  TakenBy,
} from '../../platform/database/generated/enums.js';

/** An order as every screen shows it. The dates are ISO texts, and the amounts, pesos. */
export interface OrderView {
  id: string;
  code: string;
  conversationId: string;
  createdAt: string;
  takenBy: TakenBy;
  /** Everything the customer wrote is data: the web never shows it as HTML (T-31). */
  customer: { name: string | null; phone: string };
  items: OrderItemView[];
  address: string;
  /** How they said they would pay. */
  paymentMethod: PaymentMethod;
  subtotal: number;
  deliveryFee: number;
  total: number;
  status: OrderStatus;
  /** Why it waits, only while it is `pending_approval`. */
  hold: 'large_order' | 'prepayment' | null;
  /** Who left it in its status, and when. */
  lastChange: { by: 'system' | 'customer' | 'staff'; staffName: string | null; at: string };
  /** The only buttons the web may offer. `cancelled` and `rejected` need a reason (D-77). */
  staffMoves: OrderStatus[];
  payment: PaymentView;
}

export interface OrderItemView {
  name: string;
  quantity: number;
  modifiers: string[];
  notes: string;
  /** Of all its units, with their modifiers. */
  total: number;
}

export type PaymentView =
  | { status: 'pending'; receiptMessageId: null }
  | { status: 'receipt_received'; receiptMessageId: string }
  | {
      status: 'paid';
      receiptMessageId: string | null;
      paidWith: PaymentMethod;
      paidAt: string;
      paidByName: string;
    };

/** Body of a 409: somebody did it before. It brings the order as it is now, and who did it (T-20). */
export interface OrderConflict {
  code: 'not_allowed' | 'already_paid';
  order: OrderView;
}
