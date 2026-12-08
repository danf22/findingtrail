import type { ReactNode } from 'react';
import { Authenticator } from '@aws-amplify/ui-react';
import '@aws-amplify/ui-react/styles.css';
/** Cognito login (MFA and groups managed by the user pool). Not validated against a real user pool. */
export default function AmplifyAuth({ children }: { children: (signOut?: () => void) => ReactNode }) {
  return <Authenticator hideSignUp>{({ signOut }) => <>{children(signOut)}</>}</Authenticator>;
}
