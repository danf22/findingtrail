import type { ReactNode } from 'react';
import { Authenticator } from '@aws-amplify/ui-react';
import '@aws-amplify/ui-react/styles.css';
/** Login de Cognito (MFA y grupos gestionados por el user pool). Sin validar contra un user pool real. */
export default function AmplifyAuth({ children }: { children: (signOut?: () => void) => ReactNode }) {
  return <Authenticator hideSignUp>{({ signOut }) => <>{children(signOut)}</>}</Authenticator>;
}
