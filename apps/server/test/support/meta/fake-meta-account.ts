/** A number of the messaging account, as Meta describes it. */
export interface FakePhoneNumber {
  id: string;
  display_phone_number: string;
  verified_name: string;
  status: string;
  platform_type: string;
  is_on_biz_app: boolean;
}

export type GraphAnswer = { status: 200; body: unknown } | { status: number; code: number };

const refused = (status: number, code: number): GraphAnswer => ({ status, code });

/**
 * What Meta knows of the app, its token, the messaging account and its numbers: the part of the API
 * that connecting a restaurant uses. A test changes any of it before calling.
 */
export class FakeMetaAccount {
  readonly appId = '3001';
  readonly appSecret = 'fake-app-secret';
  readonly messagingAccountId = '2001';
  token = {
    app_id: this.appId,
    is_valid: true,
    /** In seconds. Zero is never. */
    expires_at: 0,
    scopes: ['whatsapp_business_management', 'whatsapp_business_messaging'],
  };
  webhooks = [
    {
      object: 'whatsapp_business_account',
      callback_url: 'https://closy.example.com/webhooks/whatsapp',
      active: true,
      fields: [{ name: 'messages', version: 'v27.0' }],
    },
  ];
  numbers: FakePhoneNumber[] = [
    {
      id: '1001',
      display_phone_number: '+57 300 0000011',
      verified_name: 'Restaurante de prueba',
      status: 'PENDING',
      platform_type: 'NOT_APPLICABLE',
      is_on_biz_app: false,
    },
  ];
  /** The two-step verification PIN that the number already had. */
  pin: string | undefined;
  subscribed = false;

  constructor(private readonly accessToken: string) {}

  /** Undefined if the address is not one of these. */
  answer(method: string, address: URL, bearer: string | undefined, body: unknown) {
    const [, , id = '', edge] = address.pathname.split('/');
    const query = address.searchParams;
    if (method === 'GET' && (id === 'debug_token' || edge === 'subscriptions')) {
      return this.answerToApp(query, edge === 'subscriptions' ? id : undefined);
    }
    const number = this.numbers.find((one) => one.id === id);
    const isOfAccount = edge === 'phone_numbers' || edge === 'subscribed_apps';
    const isOfNumber = edge === 'register' || (edge === undefined && number !== undefined);
    if (!isOfAccount && !isOfNumber) {
      return undefined;
    }
    if (bearer !== this.accessToken || !this.token.is_valid) {
      return refused(401, 190);
    }
    if (isOfAccount) {
      return id === this.messagingAccountId
        ? this.answerOfAccount(method, edge)
        : refused(400, 100);
    }
    if (!number) {
      return refused(400, 100);
    }
    return edge === 'register' ? this.register(number, body) : describeNumber(number, query);
  }

  /** The app identifies itself with its secret. */
  private answerToApp(query: URLSearchParams, appId: string | undefined): GraphAnswer {
    if (query.get('access_token') !== `${this.appId}|${this.appSecret}`) {
      return refused(400, 190);
    }
    if (appId !== undefined) {
      return { status: 200, body: { data: this.webhooks } };
    }
    if (query.get('input_token') !== this.accessToken) {
      return { status: 200, body: { data: { is_valid: false, scopes: [] } } };
    }
    return this.token.app_id === this.appId
      ? { status: 200, body: { data: this.token } }
      : refused(400, 100);
  }

  private answerOfAccount(method: string, edge: string): GraphAnswer {
    if (edge === 'subscribed_apps' && method === 'POST') {
      this.subscribed = true;
      return { status: 200, body: { success: true } };
    }
    if (edge === 'subscribed_apps') {
      const link = 'https://www.facebook.com/games/?app_id=3001';
      const app = { id: this.appId, name: 'Closy de prueba', link };
      const data = this.subscribed ? [{ whatsapp_business_api_data: app }] : [];
      return { status: 200, body: { data } };
    }
    return {
      status: 200,
      body: {
        data: this.numbers.map(({ id, display_phone_number, verified_name }) => ({
          id,
          display_phone_number,
          verified_name,
        })),
      },
    };
  }

  private register(number: FakePhoneNumber, body: unknown): GraphAnswer {
    const { messaging_product: product, pin } = body as Record<string, unknown>;
    if (product !== 'whatsapp' || typeof pin !== 'string' || !/^\d{6}$/.test(pin)) {
      return refused(400, 100);
    }
    if (this.pin !== undefined && this.pin !== pin) {
      return refused(400, 133005);
    }
    this.pin = pin;
    number.status = 'CONNECTED';
    number.platform_type = 'CLOUD_API';
    return { status: 200, body: { success: true } };
  }
}

/** Meta gives only the fields that were asked for, and always the id. */
function describeNumber(number: FakePhoneNumber, query: URLSearchParams): GraphAnswer {
  const fields = (query.get('fields') ?? '').split(',');
  return {
    status: 200,
    body: Object.fromEntries(
      Object.entries(number).filter(([name]) => name === 'id' || fields.includes(name)),
    ),
  };
}
