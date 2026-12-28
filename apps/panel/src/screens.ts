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
  Component: ComponentType<ScreenProps>;
}

/** In the order of the menu. The first one opens after signing in. */
export const SCREENS = [
  { path: PATHS.orders, label: 'Pedidos', Component: OrdersScreen },
  { path: PATHS.conversations, label: 'Conversaciones', Component: ConversationsScreen },
  { path: PATHS.receivables, label: 'Por cobrar', Component: ReceivablesScreen },
  { path: PATHS.menu, label: 'Menú', Component: MenuScreen },
] as const satisfies Screen[];
