/** After the `#`, so that the server always serves the same page. A plain `<a href>` is enough. */
export const PATHS = {
  orders: 'pedidos',
  conversations: 'conversaciones',
  receivables: 'por-cobrar',
  menu: 'menu',
} as const;

export const orderHref = (orderId: string): string => `#/${PATHS.orders}/${orderId}`;

export const conversationHref = (conversationId: string): string =>
  `#/${PATHS.conversations}/${conversationId}`;
