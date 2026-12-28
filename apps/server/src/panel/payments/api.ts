/** A dish as the panel manages it, sold out or not. The prices are pesos. */
export interface MenuProductView {
  id: string;
  name: string;
  category: string;
  price: number;
  available: boolean;
  /** What the bot does with it now: not even an available dish, if it lacks a mandatory option. */
  isOffered: boolean;
  modifierGroups: { id: string; name: string; modifiers: MenuModifierView[] }[];
}

export interface MenuModifierView {
  id: string;
  name: string;
  additionalPrice: number;
  available: boolean;
}
