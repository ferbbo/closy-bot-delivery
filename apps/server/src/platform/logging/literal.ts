/** Each member of a union is checked on its own: one branch of a ternary may carry a variable. */
type OnlyLiterals<Text extends string> = Text extends unknown
  ? // eslint-disable-next-line @typescript-eslint/no-generated-empty-object-type -- the empty object is the point
    Record<never, never> extends Record<Text, 1>
    ? never
    : Text
  : never;

/**
 * Only a text written in the code. `string` and templates with a variable become `never`, because
 * the variable may carry what the customer wrote. It works because `{}` only fits a record without
 * required keys, and a literal is a required key.
 */
export type Literal<Text extends string> = [Text] extends [OnlyLiterals<Text>] ? Text : never;
