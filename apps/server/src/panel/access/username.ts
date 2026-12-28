/** As it is stored: capitals and spaces around do not matter. */
export function normalizeUsername(username: string): string {
  return username.trim().toLowerCase();
}
