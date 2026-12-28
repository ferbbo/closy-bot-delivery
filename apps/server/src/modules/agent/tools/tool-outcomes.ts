import type { EscalationReason } from '../../escalation/escalation.js';
import type { ModificationBlock } from '../../orders/orders.js';
import type { ToolOutcome } from '../agent-tools.js';

/**
 * Why a tool did not do what it was asked, and what the model can do about it. The hints carry no
 * figures: everything in a result may be repeated to the customer (T-12).
 */
const HINTS = {
  unknown_tool: 'Esa herramienta no existe.',
  invalid_arguments: 'Corrige los argumentos y llama de nuevo.',
  restaurant_closed: 'El restaurante está cerrado: no se toman ni se cambian pedidos.',

  category_not_found: 'Usa una de estas categorías.',
  empty_menu: 'No hay platos disponibles ahora.',

  product_not_found: 'Busca el plato con buscar_producto y usa su productId.',
  item_not_found: 'Usa el itemId de un plato que esté en el carrito.',
  invalid_modifiers: 'Usa solo opciones de este plato, sin repetir ninguna.',
  invalid_choices: 'Pregúntale al cliente qué elige en ese grupo.',
  sold_out: 'Está agotado: dilo y ofrece otra opción del menú.',
  too_many_of_item: 'Es más de lo que se puede pedir de un mismo plato.',
  too_many_in_order: 'Es más de lo que se puede pedir en un solo pedido.',

  needs_neighborhood: 'Pregúntale al cliente en qué barrio es.',
  out_of_coverage:
    'No hay domicilio a esa dirección, y no se puede tomar el pedido. Dilo y ofrece hablar con una persona del restaurante.',
  not_accepted: 'El restaurante no recibe ese medio de pago. Ofrece los que sí.',

  empty: 'El carrito está vacío.',
  incomplete: 'Falta esto antes del resumen: pídeselo al cliente.',
  unavailable: 'Ya no están disponibles: quítalos del carrito o cámbialos.',
  summary_not_read:
    'El cliente no ha leído un resumen de este carrito como está ahora. Usa resumen_pedido y pregúntale si lo confirma.',
  not_a_clear_yes:
    'El cliente no confirmó con un sí claro. Si pidió un cambio, hazlo y usa resumen_pedido; si preguntó algo, respóndelo. Luego pregúntale si confirma el pedido.',

  order_not_found: 'El cliente no tiene un pedido con ese código. Pídele que lo revise.',
  no_order_in_progress: 'El cliente no tiene ningún pedido en curso.',
  which_order: 'Tiene varios pedidos en curso: pregúntale cuál.',
  order_is_over: 'Ese pedido ya terminó: no se puede cambiar ni cancelar.',
  one_cancellation_at_a_time:
    'En este mensaje ya se cancela otro pedido. Pídele que te confirme en el siguiente si también cancelas este.',
  cart_or_order:
    'También tiene un carrito sin confirmar. Pregúntale si quiere dejar ese carrito o cancelar este pedido, que ya está confirmado. Para el carrito usa modificar_carrito con clear; para el pedido, cancelar_pedido con su código.',
  change_abandoned:
    'Al vaciar el carrito dejaste sin cambios este pedido, y agregar platos ahora haría otro. Si el cliente quiere reemplazar los platos de este, usa modificar_pedido y quítalos uno por uno con remove. Si quiere otro pedido aparte, pídele que te lo confirme en el siguiente mensaje.',
  cart_in_use:
    'El cliente está armando otro pedido. Primero debe confirmarlo, o vaciar el carrito con clear.',
  needs_a_person: 'Sigue una persona del restaurante.',
} as const;

export type ToolProblem = keyof typeof HINTS;

export function done(details: object): ToolOutcome {
  return { ok: true, content: JSON.stringify(details), ending: null };
}

export function refused(error: ToolProblem, details: object = {}): ToolOutcome {
  const content = JSON.stringify({ error, hint: HINTS[error], ...details });
  return { ok: false, content, ending: null };
}

/** The bot may not do it, and somebody of the restaurant decides. */
export function passedToPerson(reason: EscalationReason): ToolOutcome {
  return { ...refused('needs_a_person'), ending: { kind: 'escalate', reason } };
}

/** From docs/contratos/lote-2.md. `paid` is why an order is not cancelled. */
export const REASON_OF_BLOCK: Record<ModificationBlock | 'paid', EscalationReason> = {
  over_limit: 'large_order',
  too_late: 'order_in_preparation',
  payment_started: 'order_with_payment',
  paid: 'order_with_payment',
};
