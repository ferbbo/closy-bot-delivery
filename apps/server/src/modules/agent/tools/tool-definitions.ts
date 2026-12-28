import type { ToolDefinition } from '../../../platform/ai/language-model.js';
import { TOOL_NAMES, type ToolName, toolParameters } from '../tool-arguments.js';

/** What the model reads to choose a tool. It says nothing that a restaurant may change. */
const DESCRIPTIONS: Record<ToolName, string> = {
  buscar_producto:
    'Busca platos del menú por lo que pide el cliente, sin la cantidad. Devuelve productId, precio, opciones y lo que está agotado. Úsala antes de agregar un plato.',
  ver_menu:
    'Con category en null da las categorías con sus platos y precios. Con una categoría da sus platos completos, con productId y opciones.',
  consultar_negocio:
    'Horario y si está abierto ahora, zonas de domicilio con su tarifa, medios de pago, políticas y preguntas frecuentes. Lo que no aparece aquí no se sabe.',
  modificar_carrito:
    'Cambia el carrito. add agrega un plato con el productId que dio otra herramienta; modifierIds lleva las opciones elegidas y notes, lo que pidió el cliente sobre ese plato, como «sin cebolla». update cambia un plato que ya está, por su itemId: modifierIds reemplaza todas sus opciones, así que incluye las que se quedan. remove quita un plato. clear abandona el carrito: si era el cambio de un pedido, ese pedido queda como estaba. Para reemplazar los platos de un pedido usa remove, no clear.',
  fijar_entrega:
    'Guarda la dirección y consulta su tarifa. address lleva la calle y el número, y lo que ayude a llegar; si el cliente no los dio, pregúntalos antes. neighborhood es el barrio que dijo el cliente, o null si no lo dijo: no lo supongas.',
  fijar_pago:
    'Guarda cómo piensa pagar el cliente: cash es efectivo, nequi es Nequi y transfer es transferencia. No significa que ya pagó.',
  resumen_pedido:
    'Prepara el resumen con el total, que el cliente debe leer antes de confirmar. El sistema lo agrega al final de tu mensaje. Pídelo cuando ya estén los platos, la dirección y el medio de pago, y otra vez después de cualquier cambio.',
  confirmar_pedido:
    'Crea el pedido, o aplica el cambio de uno que ya existía. Solo cuando el cliente responde que sí, sin cambios ni condiciones, a un resumen que leyó en un mensaje anterior. El sistema le responde al cliente.',
  modificar_pedido:
    'Vuelve a abrir en el carrito un pedido ya confirmado, para cambiarlo con las demás herramientas. El pedido sigue igual hasta que el cliente confirme el resumen nuevo. orderCode es el código que dijo el cliente, o null si no dijo ninguno.',
  estado_pedido:
    'Dice cómo van los pedidos del cliente: estado, platos, total y pago. orderCode es el código que dijo el cliente, o null si no dijo ninguno.',
  cancelar_pedido:
    'Cancela un pedido ya confirmado, solo si el cliente lo pide con claridad. Para dejar de armar uno sin confirmar, o no cambiar uno, usa modificar_carrito con clear. orderCode es el código que dijo el cliente, o null si no dijo ninguno.',
  pedir_humano:
    'Pasa la conversación a una persona del restaurante, que le responde al cliente. customer_request: el cliente pide hablar con alguien. sensitive_topic: insultos, reclamos o devoluciones de dinero, y también si dice que ya pagó un pedido cancelado o rechazado, aunque no pida la devolución. out_of_coverage: su dirección está fuera de las zonas y quiere hablar con el restaurante.',
};

export const TOOL_DEFINITIONS: readonly ToolDefinition[] = TOOL_NAMES.map((name) => ({
  name,
  description: DESCRIPTIONS[name],
  parameters: toolParameters(name),
}));
