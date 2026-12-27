import { z } from 'zod';

import { cartChangeSchema, deliveryRequestSchema } from '../cart/cart.js';
import { escalationReasonSchema } from '../escalation/escalation.js';

/** The code that the customer says aloud. Without one, the order they are talking about. */
const orderCodeSchema = z.object({ orderCode: z.string().trim().min(1).max(20).nullable() });

const noArguments = z.object({});

/**
 * Every tool of the agent, and what the model may ask of it. None admits a price, a total, a
 * status, a restaurant or a customer: a schema drops what it does not name.
 */
export const TOOL_ARGUMENTS = {
  /** What matches in the menu, with the identifiers that `modificar_carrito` asks for. */
  buscar_producto: z.object({ query: z.string().trim().min(1).max(200) }),
  /** The menu, or one of its categories. */
  ver_menu: z.object({ category: z.string().trim().min(1).max(100).nullable() }),
  /** Hours, zones and fees, payment methods, policies and frequent questions. */
  consultar_negocio: noArguments,
  /** Inside a field because providers only admit an object as arguments, not a choice of them. */
  modificar_carrito: z.object({ change: cartChangeSchema }),
  fijar_entrega: deliveryRequestSchema,
  /** How they plan to pay. It says nothing about the money. */
  fijar_pago: z.object({ paymentMethod: z.enum(['cash', 'nequi', 'transfer']) }),
  /** The customer has to read it before confirming. */
  resumen_pedido: noArguments,
  confirmar_pedido: noArguments,
  /** Puts a confirmed order back in the cart, for the other tools to change it (D-72). */
  modificar_pedido: orderCodeSchema,
  estado_pedido: orderCodeSchema,
  cancelar_pedido: orderCodeSchema,
  /** The other reasons are for the code to find out. A refund is a `sensitive_topic`. */
  pedir_humano: z.object({
    reason: escalationReasonSchema.extract([
      'customer_request',
      'sensitive_topic',
      'out_of_coverage',
    ]),
  }),
} as const;

export type ToolName = keyof typeof TOOL_ARGUMENTS;

export const TOOL_NAMES = Object.keys(TOOL_ARGUMENTS) as ToolName[];

/** The ones that a closed restaurant does not do (P-09). Cancelling an order is always possible. */
export const ORDERING_TOOLS: ReadonlySet<ToolName> = new Set([
  'modificar_carrito',
  'fijar_entrega',
  'fijar_pago',
  'resumen_pedido',
  'confirmar_pedido',
  'modificar_pedido',
]);

/** A call that can be run: its name exists and its arguments match. */
export type ValidToolCall = {
  [Name in ToolName]: { name: Name; arguments: z.infer<(typeof TOOL_ARGUMENTS)[Name]> };
}[ToolName];

export type ParsedToolCall =
  | { ok: true; call: ValidToolCall }
  | { ok: false; problem: 'unknown_tool' }
  /** The arguments that do not match, for the model to correct them. None if it gave no object. */
  | { ok: false; problem: 'invalid_arguments'; fields: string[] };

/** What the model wrote enters only through here. */
export function parseToolCall(call: { name: string; arguments: unknown }): ParsedToolCall {
  if (!isToolName(call.name)) {
    return { ok: false, problem: 'unknown_tool' };
  }
  const parsed = TOOL_ARGUMENTS[call.name].safeParse(call.arguments);
  return parsed.success
    ? { ok: true, call: { name: call.name, arguments: parsed.data } as ValidToolCall }
    : {
        ok: false,
        problem: 'invalid_arguments',
        fields: [...new Set(parsed.error.issues.map(({ path }) => path.join('.')))].filter(Boolean),
      };
}

/** The arguments of a tool as the JSON Schema that the providers ask for. */
export function toolParameters(name: ToolName): Record<string, unknown> {
  // As input: what has a default value may be left out.
  const parameters: Record<string, unknown> = z.toJSONSchema(TOOL_ARGUMENTS[name], { io: 'input' });
  delete parameters.$schema;
  return parameters;
}

export function isToolName(name: string): name is ToolName {
  return Object.hasOwn(TOOL_ARGUMENTS, name);
}
