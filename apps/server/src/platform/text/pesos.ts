/** As the customer and the panel read an amount: `$28.000`. */
export function formatPesos(amount: number): string {
  return `$${amount.toFixed().replace(/\B(?=(\d{3})+$)/g, '.')}`;
}
