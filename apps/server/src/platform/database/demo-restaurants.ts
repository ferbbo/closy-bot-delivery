import { PrismaPg } from '@prisma/adapter-pg';

import { type Prisma, PrismaClient } from './generated/client.js';

/** The same person orders from both restaurants: they must be two unrelated customers. */
const SHARED_CUSTOMER_PHONE = '573000000001';

/** No password matches it: the access script sets the real one. */
const NO_PASSWORD = '!';

interface DemoRestaurant {
  /** First block of every identifier, so that loading the data again finds the same rows. */
  prefix: string;
  name: string;
  whatsappNumber: string;
  username: string;
  openingHours: { day: number; open: string; close: string }[];
  faqs: { question: string; answer: string }[];
  zones: { name: string; fee: number; neighborhoods: string[] }[];
  products: {
    name: string;
    description: string;
    category: string;
    price: number;
    groups?: { name: string; min: number; max: number; modifiers: Record<string, number> }[];
  }[];
}

const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];

const RESTAURANTS: DemoRestaurant[] = [
  {
    prefix: '00000001',
    name: 'Hamburguesas La Prueba',
    whatsappNumber: '573000000011',
    username: 'encargado.hamburguesas',
    openingHours: EVERY_DAY.map((day) => ({ day, open: '11:00', close: '22:00' })),
    faqs: [{ question: '¿Tienen parqueadero?', answer: 'Sí, frente al local.' }],
    zones: [
      { name: 'Centro', fee: 5_000, neighborhoods: ['La Candelaria', 'Las Nieves'] },
      { name: 'Chapinero', fee: 8_000, neighborhoods: ['Chapinero Alto', 'Marly'] },
    ],
    products: [
      {
        name: 'Hamburguesa clásica',
        description: 'Carne de res, queso, lechuga y tomate',
        category: 'Hamburguesas',
        price: 22_000,
        groups: [
          { name: 'Término', min: 1, max: 1, modifiers: { 'Término medio': 0, 'Bien asada': 0 } },
          { name: 'Adiciones', min: 0, max: 3, modifiers: { Tocineta: 4_000, Queso: 3_000 } },
        ],
      },
      {
        name: 'Papas a la francesa',
        description: 'Porción personal',
        category: 'Acompañamientos',
        price: 8_000,
      },
      { name: 'Gaseosa', description: '400 ml', category: 'Bebidas', price: 5_000 },
    ],
  },
  {
    prefix: '00000002',
    name: 'Pizzería El Ensayo',
    whatsappNumber: '573000000022',
    username: 'encargado.pizzeria',
    // Closes after midnight.
    openingHours: EVERY_DAY.map((day) => ({ day, open: '17:00', close: '01:00' })),
    faqs: [{ question: '¿Hay opción vegetariana?', answer: 'Sí, la pizza margarita.' }],
    // The same zone name as the other restaurant, with another fee.
    zones: [{ name: 'Centro', fee: 6_500, neighborhoods: ['La Candelaria'] }],
    products: [
      {
        name: 'Pizza margarita',
        description: 'Tomate, mozzarella y albahaca',
        category: 'Pizzas',
        price: 30_000,
        groups: [
          { name: 'Tamaño', min: 1, max: 1, modifiers: { Mediana: 0, Familiar: 15_000 } },
          { name: 'Adiciones', min: 0, max: 2, modifiers: { Champiñones: 5_000, Queso: 4_000 } },
        ],
      },
      { name: 'Gaseosa', description: '1,5 litros', category: 'Bebidas', price: 9_000 },
    ],
  },
];

/**
 * Two fictional restaurants, to see and test the separation. It connects as the owner because the
 * application cannot create restaurants. What is already there stays as it is.
 */
export async function seedDemoRestaurants(ownerUrl: string): Promise<void> {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: ownerUrl }) });
  try {
    await prisma.$transaction(async (tx) => {
      for (const restaurant of RESTAURANTS) {
        await seedRestaurant(tx, restaurant);
      }
    });
  } finally {
    await prisma.$disconnect();
  }
}

async function seedRestaurant(tx: Prisma.TransactionClient, demo: DemoRestaurant): Promise<void> {
  let lastId = 0;
  const nextId = () => `${demo.prefix}-0000-4000-8000-${(++lastId).toString(16).padStart(12, '0')}`;
  const restaurantId = nextId();
  const products: Prisma.ProductCreateManyInput[] = [];
  const groups: Prisma.ModifierGroupCreateManyInput[] = [];
  const modifiers: Prisma.ModifierCreateManyInput[] = [];

  for (const { groups: productGroups = [], ...product } of demo.products) {
    const productId = nextId();
    products.push({ id: productId, restaurantId, ...product });
    for (const { name, min, max, modifiers: options } of productGroups) {
      const modifierGroupId = nextId();
      groups.push({
        id: modifierGroupId,
        restaurantId,
        productId,
        name,
        minChoices: min,
        maxChoices: max,
      });
      for (const [option, additionalPrice] of Object.entries(options)) {
        modifiers.push({
          id: nextId(),
          restaurantId,
          modifierGroupId,
          name: option,
          additionalPrice,
        });
      }
    }
  }

  const skipDuplicates = true;
  await tx.restaurant.createMany({
    data: {
      id: restaurantId,
      name: demo.name,
      whatsappNumber: demo.whatsappNumber,
      whatsappPhoneNumberId: `demo-${demo.prefix}`,
      openingHours: demo.openingHours,
      paymentMethods: ['cash', 'nequi', 'transfer'],
      faqs: demo.faqs,
    },
    skipDuplicates,
  });
  await tx.staffUser.createMany({
    data: {
      id: nextId(),
      restaurantId,
      name: 'Encargado de prueba',
      username: demo.username,
      passwordHash: NO_PASSWORD,
    },
    skipDuplicates,
  });
  await tx.product.createMany({ data: products, skipDuplicates });
  await tx.modifierGroup.createMany({ data: groups, skipDuplicates });
  await tx.modifier.createMany({ data: modifiers, skipDuplicates });
  await tx.deliveryZone.createMany({
    data: demo.zones.map((zone) => ({ id: nextId(), restaurantId, ...zone })),
    skipDuplicates,
  });
  await tx.customer.createMany({
    data: { id: nextId(), restaurantId, phone: SHARED_CUSTOMER_PHONE, name: 'Cliente de prueba' },
    skipDuplicates,
  });
}
