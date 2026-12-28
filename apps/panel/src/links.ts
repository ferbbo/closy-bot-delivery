/** After the `#`, so that the server always serves the same page. A plain `<a href>` is enough. */
export const orderHref = (orderId: string): string => `#/pedidos/${orderId}`;

export const conversationHref = (conversationId: string): string =>
  `#/conversaciones/${conversationId}`;
