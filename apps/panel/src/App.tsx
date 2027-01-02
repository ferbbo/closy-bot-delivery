import type { StaffView } from './api.js';
import { callApi } from './shell/http.js';
import { Shell } from './shell/Shell.js';
import { SignIn } from './shell/SignIn.js';
import { useAccess } from './shell/use-access.js';

const readSession = async () => (await callApi('GET', 'session')) as StaffView;

export function App() {
  const { access, onSignedIn, onSignedOut } = useAccess(readSession);

  switch (access.status) {
    case 'checking':
      return access.hasFailed ? (
        <main className="grid max-w-prose justify-items-start gap-4 p-8">
          <p role="alert">
            El panel no responde. Sigue intentando solo; si tarda, revisa el internet de esta
            tableta.
          </p>
        </main>
      ) : null;
    case 'signed_out':
      return (
        <SignIn
          title="Entra al panel"
          noAnswer="El panel no responde. Revisa el internet de esta tableta e intenta otra vez."
          hasExpired={access.hasExpired}
          send={async (credentials) => (await callApi('POST', 'session', credentials)) as StaffView}
          onSignedIn={onSignedIn}
        />
      );
    case 'signed_in':
      return <Shell staff={access.session} onSignedOut={onSignedOut} />;
  }
}
