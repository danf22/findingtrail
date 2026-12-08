import { defineAuth } from '@aws-amplify/backend';
import { MFA_MODE } from './mfa-config';

export const auth = defineAuth({
  loginWith: { email: true },
  multifactor: MFA_MODE === 'OFF' ? { mode: 'OFF' } : { mode: MFA_MODE, totp: true, sms: false },
  groups: ['admin', 'viewer'],
});
