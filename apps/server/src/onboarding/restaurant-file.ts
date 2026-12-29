import { z } from 'zod';

import { type OpeningWindow, openingHoursSchema } from '../modules/catalog/catalog.js';
import { PaymentMethod, PrepaymentPolicy } from '../platform/database/generated/enums.js';
import { type JsonFileResult, parseJsonFile, readableText } from '../platform/text/json-file.js';

/** In the order of `openingHoursSchema`, which counts from Sunday. */
const DAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'] as const;

const requiredText = (maxLength: number) =>
  readableText(maxLength).refine((value) => /[\p{L}\p{N}]/u.test(value), {
    error: 'debe tener letras o números',
  });

/** The bot reads these lists to the customer: a repeated one would be said twice. */
const withoutRepeated = (values: unknown[]) => new Set(values).size === values.length;
const REPEATED = { error: 'tiene algo repetido' };

const metaId = z.string().regex(/^\d+$/, { error: 'es el identificador que da Meta, solo cifras' });

const { open, close } = openingHoursSchema.element.shape;
const HOUR_RULE = 'debe ser una hora de 24 horas con cuatro cifras, como 09:00';

const openingHours = z
  .array(
    z.strictObject({
      days: z.array(z.enum(DAYS)).min(1).refine(withoutRepeated, REPEATED),
      open: z.string().refine((value) => open.safeParse(value).success, { error: HOUR_RULE }),
      close: z.string().refine((value) => close.safeParse(value).success, { error: HOUR_RULE }),
    }),
  )
  .min(1)
  .transform((windows): OpeningWindow[] =>
    windows.flatMap(({ days, ...hours }) =>
      days.map((day) => ({ day: DAYS.indexOf(day), ...hours })),
    ),
  );

const restaurantFileSchema = z.strictObject({
  /** The menu file must carry the same one. */
  name: requiredText(100),
  whatsappNumber: z
    .string()
    .transform((value) => value.replace(/[\s+()-]/g, ''))
    .refine((value) => /^[1-9]\d{6,14}$/.test(value), {
      error: 'debe llevar el indicativo del país, como 573001234567',
    }),
  /** The app of Meta of this environment. */
  appId: metaId,
  /** What Meta called WABA. */
  messagingAccountId: metaId,
  openingHours,
  paymentMethods: z.array(z.enum(PaymentMethod)).min(1).refine(withoutRepeated, REPEATED),
  prepayment: z.enum(PrepaymentPolicy).default('never'),
  policies: readableText(2_000).default(''),
  faqs: z
    .array(z.strictObject({ question: requiredText(300), answer: requiredText(1_000) }))
    .default([]),
});

export type RestaurantFile = z.output<typeof restaurantFileSchema>;

export function parseRestaurantFile(content: Uint8Array): JsonFileResult<RestaurantFile> {
  return parseJsonFile(content, restaurantFileSchema);
}
