import {
  Banknote,
  type LucideIcon,
  MessageCircle,
  ReceiptText,
  UtensilsCrossed,
} from 'lucide-react';
import type { ComponentType } from 'react';

import { PATHS } from './links.js';
import { ConversationsScreen } from './screens/conversations/ConversationsScreen.js';
import { MenuScreen } from './screens/menu/MenuScreen.js';
import { OrdersScreen } from './screens/orders/OrdersScreen.js';
import { ReceivablesScreen } from './screens/payments/ReceivablesScreen.js';

export interface ScreenProps {
  /** What comes after the path, such as the conversation to open. */
  id: string | null;
}

export interface Screen {
  path: string;
  label: string;
  Icon: LucideIcon;
  /** It takes the whole room and scrolls inside, instead of being a page. */
  isFull?: boolean;
  Component: ComponentType<ScreenProps>;
}

/** In the order of the menu. The first one opens after signing in. */
export const SCREENS = [
  {
    path: PATHS.orders,
    label: 'Pedidos',
    Icon: ReceiptText,
    isFull: true,
    Component: OrdersScreen,
  },
  {
    path: PATHS.conversations,
    label: 'Conversaciones',
    Icon: MessageCircle,
    Component: ConversationsScreen,
  },
  { path: PATHS.receivables, label: 'Por cobrar', Icon: Banknote, Component: ReceivablesScreen },
  { path: PATHS.menu, label: 'Menú', Icon: UtensilsCrossed, Component: MenuScreen },
] as const satisfies Screen[];
