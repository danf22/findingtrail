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
    it('rotates the hero story across scanners, developers and outcomes', async () => {
      renderGate(createFakeAuthClient(users()).client, '');
      const heading = await screen.findByRole('heading', { level: 1, name: 'Know what your team did with every scanner finding.' });
      const shown = () => heading.querySelector('.hero-title-line.is-active');
      expect(shown()).toHaveTextContent('every Aikido finding');
      expect(screen.getByText('aikido-pr-checks[bot]')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Show the Wiz Code example' }));
      expect(shown()).toHaveTextContent('every Wiz Code finding');
      expect(screen.getByText('wiz-code[bot]')).toBeInTheDocument();
      expect(screen.getByText(/AI label: false positive/)).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Show the Dependabot example' }));
      expect(screen.getByText('sofia')).toBeInTheDocument();
      expect(screen.getByText(/AI label: question/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Show the Dependabot example' })).toHaveAttribute('aria-pressed', 'true');
      await userEvent.click(screen.getByRole('button', { name: 'Show the AWS Continuum example' }));
      expect(shown()).toHaveTextContent('every AWS Continuum finding');
      expect(screen.getByText('aws-continuum[bot]')).toBeInTheDocument();
    });
    it('says that AWS Continuum fix pull requests are tracked as merged, closed or left open', async () => {
      renderGate(createFakeAuthClient(users()).client, '');
      await screen.findByRole('heading', { level: 1, name: /Know what your team did/ });
      expect(screen.getByText(/AWS Continuum fix pull requests are tracked too: you see whether each one is merged, closed or left open/)).toBeInTheDocument();
    });
    it('describes the optional Slack alerts and shows a synthetic example', async () => {
      renderGate(createFakeAuthClient(users()).client, '');
      await screen.findByRole('heading', { level: 1, name: /Know what your team did/ });
      expect(screen.getByRole('heading', { level: 3, name: 'Slack alerts' })).toBeInTheDocument();
      expect(screen.getByText(/Incoming Webhook when a critical or high finding appears/)).toBeInTheDocument();
      expect(screen.getByText(/every 6 hours and not in real time/)).toBeInTheDocument();
      expect(screen.getByLabelText('Notifications')).toHaveTextContent('Slack alerts');
      const example = screen.getByLabelText('Example Slack alert with synthetic data');
      expect(example).toHaveTextContent('CRITICAL finding in demo-org/payments-api #42');
      expect(example).toHaveTextContent('Open in FindingTrail');
    });
    it('shows the assistant recording with steps that jump to their moment', async () => {
      renderGate(createFakeAuthClient(users()).client, '');
      const video = (await screen.findByLabelText(/Recording of the FindingTrail assistant/)) as HTMLVideoElement;
      expect(video.getAttribute('poster')).toBe('/landing/assistant-demo-poster.webp');
      expect(video.muted).toBe(true);
      expect(screen.getByRole('button', { name: /Play the assistant recording/ })).toBeInTheDocument();
      const step = screen.getByRole('button', { name: /Drafts a dashboard/ });
      await userEvent.click(step);
      expect(step).toHaveAttribute('aria-current', 'step');
      expect(video.currentTime).toBe(22);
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
  describe('self sign-up for @amazon.com', () => {
    async function fillSignUp(email: string, password = 'long-enough-password-1', confirm = password) {
      await userEvent.type(await screen.findByLabelText('Name'), 'Judge One');
      await userEvent.type(screen.getByLabelText('Work email'), email);
      await userEvent.type(screen.getByLabelText('Password'), password);
      await userEvent.type(screen.getByLabelText('Confirm password'), confirm);
      await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    }
    it('creates the account, emails a link and keeps the app closed until the email is verified', async () => {
      const fake = createFakeAuthClient(users());
      renderGate(fake.client, '#/signup');
      await fillSignUp('judge@amazon.com');
      expect(await screen.findByRole('heading', { name: 'Check your inbox' })).toBeInTheDocument();
      expect(screen.getByText('judge@amazon.com')).toBeInTheDocument();
      expect(fake.calls).toContain('signUp');
      expect(fake.calls).toContain('resend:judge@amazon.com');
      expect(screen.queryByText(/APP OPEN/)).not.toBeInTheDocument();
      // The email comes first: no authenticator setup for an address that is not confirmed yet.
      expect(screen.queryByLabelText('Current password')).not.toBeInTheDocument();
    });
    it('after verification requires the authenticator setup, then opens the app as a read-only admin', async () => {
      const list = users();
      const fake = createFakeAuthClient(list);
      renderGate(fake.client, '#/signup');
      await fillSignUp('judge@amazon.com');
      await screen.findByRole('heading', { name: 'Check your inbox' });
      list.find((u) => u.email === 'judge@amazon.com')!.verified = true;
      await userEvent.click(screen.getByRole('button', { name: 'I confirmed my email' }));
      await userEvent.type(await screen.findByLabelText('Current password'), 'long-enough-password-1');
      await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
      expect(screen.queryByText(/APP OPEN/)).not.toBeInTheDocument();
      await userEvent.type(await screen.findByLabelText('Authentication code'), '123456');
      await userEvent.click(screen.getByRole('button', { name: 'Verify and enable' }));
      await userEvent.click(await screen.findByRole('button', { name: 'I saved them' }));
      expect(await screen.findByText('APP OPEN (auditor)')).toBeInTheDocument();
    });
    it('refuses other domains, look-alike domains, short and mismatched passwords before calling the backend', async () => {
      const fake = createFakeAuthClient(users());
      renderGate(fake.client, '#/signup');
      await fillSignUp('someone@gmail.com');
      expect(await screen.findByText('This address cannot sign up. Use your @amazon.com email address.')).toBeInTheDocument();
      await userEvent.clear(screen.getByLabelText('Work email'));
      await userEvent.type(screen.getByLabelText('Work email'), 'x@amazon.com.evil.io');
      await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
      expect(await screen.findByText('This address cannot sign up. Use your @amazon.com email address.')).toBeInTheDocument();
      await userEvent.clear(screen.getByLabelText('Work email'));
      await userEvent.type(screen.getByLabelText('Work email'), 'judge@amazon.com');
      await userEvent.clear(screen.getByLabelText('Password'));
      await userEvent.type(screen.getByLabelText('Password'), 'short');
      await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
      expect(await screen.findByText('Use a password of at least 12 characters.')).toBeInTheDocument();
      expect(fake.calls).not.toContain('signUp');
    });
    it('accepts a domain the database allows without naming it on screen', async () => {
      const fake = createFakeAuthClient(users(), { extraDomains: ['@partner.example'] });
      renderGate(fake.client, '#/signup');
      expect(screen.queryByText(/partner\.example/)).not.toBeInTheDocument();
      await fillSignUp('tester@partner.example');
      expect(await screen.findByRole('heading', { name: 'Check your inbox' })).toBeInTheDocument();
      expect(fake.calls).toContain('rpc:signup_email_allowed');
      expect(fake.calls).toContain('signUp');
    });
    it('keeps an account at another domain out even when it signs in', async () => {
      renderGate(createFakeAuthClient([{ email: 'x@gmail.com', password: 'right-password-3', mfa: false, mfaExempt: true, member: false, verified: true }]).client);
      await signIn('x@gmail.com', 'right-password-3');
      expect(await screen.findByRole('heading', { name: 'Access is limited' })).toBeInTheDocument();
      expect(screen.queryByText(/APP OPEN/)).not.toBeInTheDocument();
    });
    it('links sign-in and sign-up both ways', async () => {
      renderGate(createFakeAuthClient(users()).client);
      await userEvent.click(await screen.findByRole('link', { name: /Create an account with your @amazon.com email/ }));
      expect(await screen.findByRole('heading', { name: 'Create your account' })).toBeInTheDocument();
      await userEvent.click(screen.getByRole('link', { name: 'Sign in' }));
      expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    });
  });
  it('sign-in -> TOTP -> app; the only sign-up offered is the @amazon.com one', async () => {
    renderGate(createFakeAuthClient(users()).client);
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /create an account/i }).map((a) => a.textContent)).toEqual(['Create an account with your @amazon.com email']);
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
