/**
 * What the customer wrote goes to the model between these marks, that the instructions explain. It
 * cannot close them: its «<» is another character (D-124).
 */
export function fromCustomer(text: string): string {
  return `<cliente>${text.replaceAll('<', '‹')}</cliente>`;
}

/** The model copies them now and then: they are ours, and nobody has to read them. */
export function withoutMarks(text: string): string {
  return text.replaceAll(/<\/?cliente>/gu, '');
}
