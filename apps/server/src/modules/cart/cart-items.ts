import type { Modifier, Product } from '../catalog/catalog.js';
import type { OrderItem } from '../orders/orders.js';
import type { CartItem, ChangeOutcome } from './cart.js';

export type ItemChoice = Omit<CartItem, 'id'>;

/** An item with its names and prices of now. */
export interface PricedItem {
  id: string;
  item: OrderItem;
  /** False if it, or what was chosen with it, can no longer be ordered. */
  available: boolean;
}

/** Why the menu does not admit this choice now, if there is a reason. */
export function problemOf(product: Product, modifierIds: string[]): ChangeOutcome | null {
  const chosen = chosenFrom(product, modifierIds);
  // Shorter too if one is repeated: each one is chosen once.
  if (chosen.length !== modifierIds.length) {
    return { outcome: 'invalid_modifiers' };
  }
  const names = [product, ...chosen].flatMap(({ name, available }) => (available ? [] : [name]));
  if (names.length > 0) {
    return { outcome: 'sold_out', names };
  }
  for (const { name, minChoices, maxChoices, modifiers } of product.modifierGroups) {
    const count = modifiers.filter(({ id }) => modifierIds.includes(id)).length;
    if (count < minChoices || count > maxChoices) {
      return { outcome: 'invalid_choices', group: name, min: minChoices, max: maxChoices };
    }
  }
  return null;
}

/** The modifiers go in the order of the menu, not in the one they were asked for. */
export function priceItem(
  { id, productId, modifierIds, quantity, notes }: CartItem,
  product: Product,
): PricedItem {
  return {
    id,
    item: {
      productId,
      name: product.name,
      unitPrice: product.price,
      quantity,
      modifiers: chosenFrom(product, modifierIds).map((modifier) => ({
        modifierId: modifier.id,
        name: modifier.name,
        additionalPrice: modifier.additionalPrice,
      })),
      notes,
    },
    available: problemOf(product, modifierIds) === null,
  };
}

export function isSameDish(item: CartItem, other: Omit<ItemChoice, 'quantity'>): boolean {
  return (
    item.productId === other.productId &&
    item.notes === other.notes &&
    [...item.modifierIds].sort().join() === [...other.modifierIds].sort().join()
  );
}

/**
 * Text of the customer, in one line: with line breaks it could add a false total to the summary. It
 * also drops the marks that reverse what is read after them, and what Postgres does not store: null
 * characters and halves of an emoji.
 */
export function inOneLine(text: string): string {
  return text.replace(/[\s\p{Cc}\p{Cs}\p{Bidi_Control}]+/gu, ' ').trim();
}

function chosenFrom(product: Product, modifierIds: string[]): Modifier[] {
  return product.modifierGroups
    .flatMap(({ modifiers }) => modifiers)
    .filter(({ id }) => modifierIds.includes(id));
}
