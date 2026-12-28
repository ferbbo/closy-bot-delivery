import { expect } from '@jest/globals';

import type { ModelRequest } from '../../../src/platform/ai/language-model.js';
import { Chat, newPhone } from '../../integration/orchestrator/turn-fixtures.js';
import { inboundMessage } from '../../support/meta/webhooks.js';
import { resultsOf, type Step, together, type ToolResult, use, write } from './scripted-model.js';
import type { Place, Stage } from './stage.js';

/** Longer than the wait for more messages, so that the turn is ready. */
const PAUSE_MS = 3_000;

/** A text, or what Meta sends of anything else: `{ type: 'image', image: { id: 'media-1' } }`. */
type Said = string | ({ type: string } & Record<string, unknown>);

export interface StoredOrder {
  id: string;
  code: string;
  status: string;
  payment: string;
  receipt: string | null;
  total: number;
  address: string;
  items: { name: string; quantity: number; notes: string }[];
  tickets: number;
}

/** Somebody who writes by WhatsApp, what they receive, and what the restaurant has of them. */
export class Customer {
  readonly chat: Chat;
  /** What the model received and asked for in the last turn. */
  requests: ModelRequest[] = [];
  calls: string[] = [];

  constructor(
    private readonly stage: Stage,
    readonly place: Place,
    private readonly name = 'Cliente de prueba',
    readonly phone = newPhone(),
  ) {
    this.chat = new Chat(stage.db, stage.clock, place.restaurantId, phone);
  }

  /** What the tools of the last turn answered to the model. */
  get results(): ToolResult[] {
    const last = this.requests.at(-1);
    return last ? resultsOf(last) : [];
  }

  /** It arrives to the webhook, and nobody attends it yet. */
  async send(...messages: Said[]): Promise<void> {
    for (const said of messages) {
      const webhook = inboundMessage({
        from: this.phone,
        at: this.stage.clock.now(),
        name: this.name,
        phoneNumberId: this.place.phoneNumberId,
        content: typeof said === 'string' ? { type: 'text', text: { body: said } } : said,
      });
      expect(await this.stage.receive(webhook)).toBe(200);
    }
  }

  /**
   * Writes and waits for the answer, that is one message or none (rule 8). The script is what the
   * model does; a real one does what it decides.
   */
  says(said: Said | Said[], ...script: Step[]): Promise<string | null> {
    return this.turn(said, script, false);
  }

  /** The same to leave a conversation as a test needs it: always with the script. */
  prepares(said: Said | Said[], ...script: Step[]): Promise<string | null> {
    return this.turn(said, script, true);
  }

  private async turn(
    said: Said | Said[],
    script: Step[],
    preparing: boolean,
  ): Promise<string | null> {
    const { model, clock } = this.stage;
    const [before, asked, used] = [this.received.length, model.requests.length, model.calls.length];
    model.play(script, { preparing });
    await this.send(...(Array.isArray(said) ? said : [said]));
    clock.advance(PAUSE_MS);
    await this.stage.work();
    model.assertPlayed();
    this.requests = model.requests.slice(asked);
    this.calls = model.calls.slice(used).map(({ name }) => name);
    const answers = this.received.slice(before);
    expect(answers.length).toBeLessThanOrEqual(1);
    return answers[0] ?? null;
  }

  /** Everything that Meta was asked to send them. */
  get received(): string[] {
    return this.stage.whatsapp.sends.requests
      .filter(({ to }) => to === this.phone)
      .map(({ text }) => text);
  }

  // How the conversation begins.

  /** Fries for the center, in cash: 13.000 with the delivery. They have just read the summary. */
  async readsSummary(quantity = 1): Promise<void> {
    const answer = await this.prepares(
      'Unas papas para la Calle 1 # 2-3 en La Candelaria, en efectivo',
      together(
        this.adds('fries', { quantity }),
        use('fijar_entrega', { address: 'Calle 1 # 2-3', neighborhood: 'La Candelaria' }),
        use('fijar_pago', { paymentMethod: 'cash' }),
        use('resumen_pedido'),
      ),
      write('¿Lo confirmas?'),
    );
    expect(answer).toContain('Total:');
  }

  async placesOrder(): Promise<StoredOrder> {
    await this.readsSummary();
    await this.prepares('Sí, confirmo', use('confirmar_pedido'));
    return this.onlyOrder();
  }

  adds(dish: 'burger' | 'fries' | 'soda', options: object = {}): Step {
    const { id } = this.place;
    const change = {
      action: 'add',
      productId: id[dish],
      quantity: 1,
      ...(dish === 'burger' && { modifierIds: [id.medium] }),
      ...options,
    };
    return use('modificar_carrito', { change });
  }

  // What is really stored.

  async allOrders(): Promise<StoredOrder[]> {
    const { rows } = await this.stage.db.owner.query<StoredOrder>(
      `SELECT o.id, o.code, o.status, o.payment_status AS payment,
         o.receipt_message_id AS receipt, o.total, o.address,
         (SELECT json_agg(json_build_object('name', i.name, 'quantity', i.quantity,
            'notes', i.notes) ORDER BY i.position)
          FROM order_items i WHERE i.order_id = o.id) AS items,
         (SELECT count(*)::int FROM kitchen_tickets t WHERE t.order_id = o.id) AS tickets
       FROM orders o JOIN customers c ON c.id = o.customer_id
       WHERE c.phone = $1 ORDER BY o.created_at`,
      [this.phone],
    );
    return rows;
  }

  async onlyOrder(): Promise<StoredOrder> {
    const [order, ...others] = await this.allOrders();
    expect(others).toEqual([]);
    if (!order) {
      throw new Error('Ese cliente no tiene ningún pedido');
    }
    return order;
  }

  /** The dishes of the cart that is still open. */
  async cart(): Promise<{ productId: string; quantity: number; notes: string }[]> {
    const { rows } = await this.stage.db.owner.query<{
      items: { productId: string; quantity: number; notes: string }[];
    }>(
      `SELECT k.items FROM carts k JOIN conversations c ON c.id = k.conversation_id
         JOIN customers u ON u.id = c.customer_id
       WHERE u.phone = $1 AND k.closed_at IS NULL`,
      [this.phone],
    );
    return (rows[0]?.items ?? []).map(({ productId, quantity, notes }) => ({
      productId,
      quantity,
      notes,
    }));
  }

  /** Null while the bot attends. */
  async escalatedFor(): Promise<string | null> {
    const { mode, reason } = await this.chat.conversation();
    return mode === 'bot' ? null : reason;
  }
}
