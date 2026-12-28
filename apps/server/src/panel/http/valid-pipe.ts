import { BadRequestException, type PipeTransform } from '@nestjs/common';
import type { z } from 'zod';

/**
 * Validates what the panel sends, before any module sees it: `@Body(new ValidPipe(schema))`. An
 * identifier needs it too, or Postgres fails with one that is not a UUID.
 */
export class ValidPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: z.ZodType<T>) {}

  transform(value: unknown): T {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      // Which field, without its value: it may be data of a customer.
      throw new BadRequestException({
        code: 'invalid_request',
        fields: [...new Set(result.error.issues.map(({ path }) => path.join('.')))],
      });
    }
    return result.data;
  }
}
