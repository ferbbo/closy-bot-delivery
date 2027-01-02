import { type SubmitEvent, useState } from 'react';

import { Button } from '../components/ui/button.js';
import { Checkbox } from '../components/ui/checkbox.js';
import { Input } from '../components/ui/input.js';
import { Label } from '../components/ui/label.js';
import { ApiError } from '../panel-context.js';
import { Mark } from './Mark.js';

export interface Credentials {
  username: string;
  password: string;
}

interface SignInProps<Session> {
  title: string;
  /** What to say when nobody answers. */
  noAnswer: string;
  /** Whether they were working when their session ended. */
  hasExpired: boolean;
  /** It fails with an `ApiError`, also when they do not get in. */
  send: (credentials: Credentials) => Promise<Session>;
  onSignedIn: (session: Session) => void;
}

export function SignIn<Session>({
  title,
  noAnswer,
  hasExpired,
  send,
  onSignedIn,
}: SignInProps<Session>) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [isPasswordSeen, setIsPasswordSeen] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const signIn = async (event: SubmitEvent) => {
    event.preventDefault();
    setIsSending(true);
    setProblem(null);
    try {
      onSignedIn(await send({ username, password }));
    } catch (error) {
      setProblem(problemOf(error) ?? noAnswer);
      setIsSending(false);
    }
  };

  return (
    <main className="grid min-h-dvh place-items-center bg-rail px-4 py-6">
      <form
        className="grid w-full max-w-96 gap-5 rounded-2xl bg-card p-7"
        onSubmit={(event) => void signIn(event)}
      >
        <Mark className="size-12" />
        <h1>{title}</h1>
        {hasExpired && problem === null && <p>Tu sesión terminó. Entra otra vez para seguir.</p>}
        <div className="grid gap-1.5">
          <Label htmlFor="username">Usuario</Label>
          <Input
            id="username"
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={100}
            required
            value={username}
            onChange={({ target }) => {
              setUsername(target.value);
            }}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="password">Clave</Label>
          <Input
            id="password"
            name="password"
            type={isPasswordSeen ? 'text' : 'password'}
            autoComplete="current-password"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={200}
            required
            value={password}
            onChange={({ target }) => {
              setPassword(target.value);
            }}
          />
        </div>
        <Label className="min-h-12 font-normal">
          <Checkbox
            checked={isPasswordSeen}
            onCheckedChange={(checked) => {
              setIsPasswordSeen(checked === true);
            }}
          />
          Ver la clave
        </Label>
        {problem !== null && (
          <p className="font-semibold text-destructive" role="alert">
            {problem}
          </p>
        )}
        <Button type="submit" disabled={isSending}>
          {isSending ? 'Entrando…' : 'Entrar'}
        </Button>
      </form>
    </main>
  );
}

/** Null if there was no answer. */
function problemOf(error: unknown): string | null {
  switch (error instanceof ApiError ? error.status : undefined) {
    case 400:
    case 401:
      return 'Ese usuario y esa clave no coinciden. Revísalos e intenta otra vez.';
    case 429:
      return 'Fueron demasiados intentos. Espera 15 minutos antes de volver a probar.';
    case null:
      return null;
    default:
      return 'El panel tuvo un problema. Intenta otra vez en un minuto.';
  }
}
