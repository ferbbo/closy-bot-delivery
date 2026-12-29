/** What docs/arquitectura.md asks to watch, and Postgres itself, without which nothing else is known. */
export type Signal =
  | 'oldest_pending_turn'
  | 'slow_turns'
  | 'model_errors'
  | 'failed_messages'
  | 'tokens_per_order'
  | 'messages_per_order'
  | 'database_connections'
  | 'database_unreachable';

interface SignalRule {
  /** Above this, something is wrong. */
  limit: number;
  /** How long it has to last. */
  sustainedMs: number;
  /** While it lasts, a person is told again this often. */
  remindMs: number;
  /** For the person who reads the notice, with the value that was measured. */
  describe: (value: number) => string;
  /** The same, when it is over. */
  ended: string;
}

const HOUR_MS = 60 * 60_000;
/** What is compared by weeks takes days to change. */
const DAY_MS = 24 * HOUR_MS;

const seconds = (value: number) => `${Math.round(value).toString()} s`;
const percent = (value: number) => `${Math.round(value * 100).toString()} %`;

export const SIGNAL_RULES: Record<Signal, SignalRule> = {
  oldest_pending_turn: {
    limit: 30,
    sustainedMs: 2 * 60_000,
    remindMs: HOUR_MS,
    describe: (value) => `Un cliente lleva ${seconds(value)} esperando turno (límite: 30 s)`,
    ended: 'Los turnos vuelven a tomarse a tiempo',
  },
  slow_turns: {
    limit: 15,
    sustainedMs: 0,
    remindMs: HOUR_MS,
    describe: (value) => `5 de cada 100 respuestas tardan ${seconds(value)} o más (límite: 15 s)`,
    ended: 'Las respuestas vuelven a salir a tiempo',
  },
  model_errors: {
    limit: 0.1,
    sustainedMs: 0,
    remindMs: HOUR_MS,
    describe: (value) =>
      `Falla el ${percent(value)} de las llamadas al modelo o al transcriptor (límite: 10 %)`,
    ended: 'El modelo y el transcriptor vuelven a responder',
  },
  // The 10 minutes are the ones of `current_signals`, in the migrations.
  failed_messages: {
    limit: 0,
    sustainedMs: 0,
    remindMs: HOUR_MS,
    describe: (value) => `Mensajes que no le llegaron al cliente en 10 min: ${value.toString()}`,
    ended: 'No ha fallado otro mensaje en 10 min',
  },
  tokens_per_order: {
    limit: 0.3,
    sustainedMs: 0,
    remindMs: DAY_MS,
    describe: (value) => `Los tokens por pedido subieron ${percent(value)} en una semana`,
    ended: 'Los tokens por pedido volvieron a lo de antes',
  },
  messages_per_order: {
    limit: 0.3,
    sustainedMs: 0,
    remindMs: DAY_MS,
    describe: (value) => `Los mensajes por pedido subieron ${percent(value)} en una semana`,
    ended: 'Los mensajes por pedido volvieron a lo de antes',
  },
  database_connections: {
    limit: 0.8,
    sustainedMs: 0,
    remindMs: HOUR_MS,
    describe: (value) => `Está en uso el ${percent(value)} de las conexiones a Postgres`,
    ended: 'Postgres vuelve a tener conexiones libres',
  },
  database_unreachable: {
    limit: 0,
    sustainedMs: 2 * 60_000,
    remindMs: HOUR_MS,
    describe: () => 'Postgres no responde: el bot no puede atender',
    ended: 'Postgres vuelve a responder',
  },
};

/** Null: there is too little data to tell. Absent: it could not be measured. */
export type Readings = Partial<Record<Signal, number | null>>;
