// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { createBackendSource } from '../data/postgrestSource';
import { createDemoSource } from '../data/demoSource';
import { DataProvider } from '../data/DataProvider';
import { notifySessionExpired } from '../data/sessionExpired';
import { AuthGate } from '../ui/AuthGate';
import { demoRows, setupUi, sourceFromRows } from '../ui/testUtils';
import { createFakeAuthClient, type FakeUser } from './fakeAuthClient';
import type { AuthClientLike } from './authClient';

setupUi();

const users = (): FakeUser[] => [
  { email: 'mfa@x.io', password: 'right-password-1', mfa: true, admin: true },
  { email: 'plain@x.io', password: 'right-password-2', mfa: false },
];

function renderGate(client: AuthClientLike, hash = '#/signin') {
  window.location.hash = hash;
  window.sessionStorage.clear();
  const source = { ...sourceFromRows(demoRows), mode: 'amplify' as const };
  return render(
    <DataProvider source={source}>
      <AuthGate client={client}>
        {(signOut, role, freshSignIn, exitDemo) =>
          exitDemo ? (
            <div>
              <p>DEMO APP</p>
              <button onClick={exitDemo}>Exit demo</button>
            </div>
          ) : (
            <div>
              <p>APP OPEN ({role})</p>
              <p>{freshSignIn ? 'FRESH SIGN-IN' : 'RESTORED SESSION'}</p>
              <button onClick={signOut}>Sign out</button>
            </div>
          )
        }
      </AuthGate>
    </DataProvider>,
  );
}

async function signIn(email: string, password: string) {
  await userEvent.type(await screen.findByLabelText('Email'), email);
  await userEvent.type(screen.getByLabelText('Password'), password);
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
}

describe('AuthGate', () => {
  it('demo mode opens the app with no login', async () => {
    render(
      <DataProvider source={createDemoSource()}>
        <AuthGate>{() => <p>APP OPEN</p>}</AuthGate>
      </DataProvider>,
    );
    expect(await screen.findByText('APP OPEN')).toBeInTheDocument();
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
  });

  describe('public landing page', () => {
    it('shows the product page to signed-out visitors and opens the sign-in form from it', async () => {
      renderGate(createFakeAuthClient(users()).client, '');
      expect(await screen.findByRole('heading', { level: 1, name: /Know what your team did/ })).toBeInTheDocument();
      expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
      await userEvent.click(screen.getAllByRole('button', { name: 'Sign in' })[0]);
      expect(window.location.hash).toBe('#/signin');
      expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
      await userEvent.click(screen.getByRole('link', { name: /Back to the product page/ }));
      expect(await screen.findByRole('heading', { level: 1, name: /Know what your team did/ })).toBeInTheDocument();
    });
    it('opens the in-browser demo without an account and leaves it again', async () => {
      renderGate(createFakeAuthClient(users()).client, '');
      await userEvent.click((await screen.findAllByRole('button', { name: 'Explore the live demo' }))[0]);
      expect(await screen.findByText('DEMO APP')).toBeInTheDocument();
      expect(window.sessionStorage.getItem('findingtrail-public-demo')).toBe('1');
      await userEvent.click(screen.getByRole('button', { name: 'Exit demo' }));
      expect(await screen.findByRole('heading', { level: 1, name: /Know what your team did/ })).toBeInTheDocument();
      expect(window.sessionStorage.getItem('findingtrail-public-demo')).toBeNull();
    });
    it('never shows the demo to a signed-in user', async () => {
      window.sessionStorage.setItem('findingtrail-public-demo', '1');
      window.location.hash = '';
      const source = { ...sourceFromRows(demoRows), mode: 'amplify' as const };
      render(
        <DataProvider source={source}>
          <AuthGate client={createFakeAuthClient(users(), { restoredSession: { twoFactorEnabled: true } }).client}>
            {(_s, _r, _f, exitDemo) => <p>{exitDemo ? 'DEMO APP' : 'REAL APP'}</p>}
          </AuthGate>
        </DataProvider>,
      );
      expect(await screen.findByText('REAL APP')).toBeInTheDocument();
    });
  });
  it('sign-in -> TOTP -> app, with no sign-up link', async () => {
    renderGate(createFakeAuthClient(users()).client);
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.queryByText(/sign up|register|create account/i)).not.toBeInTheDocument();
    await signIn('mfa@x.io', 'right-password-1');
    await userEvent.type(await screen.findByLabelText('Authentication code'), '123456');
    expect(screen.queryByText(/APP OPEN/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }));
    expect(await screen.findByText('APP OPEN (admin)')).toBeInTheDocument();
    expect(screen.getByText('FRESH SIGN-IN')).toBeInTheDocument();
  });
  it('does not flag a session restored on page load as a fresh sign-in', async () => {
    renderGate(createFakeAuthClient(users(), { restoredSession: { twoFactorEnabled: true } }).client);
    expect(await screen.findByText(/APP OPEN/)).toBeInTheDocument();
    expect(screen.getByText('RESTORED SESSION')).toBeInTheDocument();
  });

  it('shows an error for a wrong password and a wrong code, and stays closed', async () => {
    renderGate(createFakeAuthClient(users()).client);
    await signIn('mfa@x.io', 'wrong-password-x');
    expect(await screen.findByText('Invalid email or password.')).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText('Password'));
    await userEvent.type(screen.getByLabelText('Password'), 'right-password-1');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await userEvent.type(await screen.findByLabelText('Authentication code'), '000000');
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }));
    expect(await screen.findByText(/That code is not valid/)).toBeInTheDocument();
    expect(screen.queryByText(/APP OPEN/)).not.toBeInTheDocument();
  });

  it('accepts a backup code on the challenge screen', async () => {
    renderGate(createFakeAuthClient(users()).client);
    await signIn('mfa@x.io', 'right-password-1');
    await userEvent.click(await screen.findByRole('button', { name: 'Use a backup code' }));
    await userEvent.type(screen.getByLabelText('Backup code'), 'BACKUP-1');
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }));
    expect(await screen.findByText('APP OPEN (admin)')).toBeInTheDocument();
  });

  it('forces a user without MFA through enrollment and shows the backup codes once', async () => {
    const fake = createFakeAuthClient(users());
    renderGate(fake.client);
    await signIn('plain@x.io', 'right-password-2');
    expect(await screen.findByRole('heading', { name: 'Set up two-step verification' })).toBeInTheDocument();
    expect(screen.queryByText(/APP OPEN/)).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Current password'), 'right-password-2');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('heading', { name: 'Scan the QR code' })).toBeInTheDocument();
    expect(await screen.findByText('JBSWY3DPEHPK3PXP')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Authentication code'), '000000');
    await userEvent.click(screen.getByRole('button', { name: 'Verify and enable' }));
    expect(await screen.findByText(/That code is not valid/)).toBeInTheDocument();
    expect(screen.queryByText(/APP OPEN/)).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Authentication code'), '123456');
    await userEvent.click(screen.getByRole('button', { name: 'Verify and enable' }));
    expect(await screen.findByRole('list', { name: 'Backup codes' })).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(10);
    expect(screen.queryByText(/APP OPEN/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'I saved them' }));
    expect(await screen.findByText('APP OPEN (viewer)')).toBeInTheDocument();
  });

  it('returns to sign-in with a notice when the data layer reports an expired session', async () => {
    renderGate(createFakeAuthClient(users()).client);
    await signIn('mfa@x.io', 'right-password-1');
    await userEvent.type(await screen.findByLabelText('Authentication code'), '123456');
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }));
    await screen.findByText('APP OPEN (admin)');
    notifySessionExpired();
    expect(await screen.findByText('Your session expired. Sign in again.')).toBeInTheDocument();
    expect(screen.queryByText(/APP OPEN/)).not.toBeInTheDocument();
  });

  it('a 401 from the data API triggers the expiry path', async () => {
    renderGate(createFakeAuthClient(users()).client);
    await signIn('mfa@x.io', 'right-password-1');
    await userEvent.type(await screen.findByLabelText('Authentication code'), '123456');
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }));
    await screen.findByText('APP OPEN (admin)');
    const chain: Record<string, unknown> = {};
    chain.eq = () => chain;
    chain.order = () => chain;
    chain.range = async () => ({ data: null, error: { status: 401 } });
    const src = createBackendSource({
      from: () => ({ select: () => chain }),
      rpc: async () => ({ data: null, error: null }),
    } as never);
    await src.getAppConfig().catch(() => {});
    await waitFor(() => expect(screen.getByText('Your session expired. Sign in again.')).toBeInTheDocument());
  });
});
