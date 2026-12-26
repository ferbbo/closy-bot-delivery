import { seedDemoRestaurants } from './platform/database/demo-restaurants.js';

const { DATABASE_MIGRATION_URL: ownerUrl, NODE_ENV } = process.env;

if (NODE_ENV === 'production') {
  console.error('Los restaurantes de ejemplo no se cargan en producción');
  process.exitCode = 1;
} else if (!ownerUrl) {
  console.error('Falta DATABASE_MIGRATION_URL');
  process.exitCode = 1;
} else {
  await seedDemoRestaurants(ownerUrl);
  console.log('Listos los dos restaurantes de ejemplo');
}
