/**
 * What the administration of the service and its page tell each other. The web imports these types,
 * so nothing here may import the database, NestJS or Node.
 */

/** Who is looking: whoever operates the service, never somebody of a restaurant. */
export interface AdminView {
  name: string;
}
