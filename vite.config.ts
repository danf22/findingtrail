import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { cspPlugin, originOf } from './csp';
// Amplify sets these two variables on every deployment build; they are inlined at build time
// (the SDK env helper is server-only). The publishable key is safe for browsers: it grants `anon` under RLS.
const backendUrl = process.env.AMPLIFY_BACKEND_URL ?? '';
const syncUrl = process.env.VITE_GITHUB_SYNC_URL ?? '';
const chatUrl = process.env.VITE_CHAT_URL ?? '';
export default defineConfig({
  plugins: [react(), cspPlugin([originOf(backendUrl), originOf(syncUrl), originOf(chatUrl)])],
  define: {
    __BACKEND_URL__: JSON.stringify(backendUrl),
    __BACKEND_KEY__: JSON.stringify(process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY ?? ''),
    // Function URL of the github-sync Lambda; empty until it is deployed (admin Connect is then disabled).
    __GITHUB_SYNC_URL__: JSON.stringify(syncUrl),
    // Function URL of the streaming chat Lambda; empty until it is deployed (the assistant is then unavailable).
    __CHAT_URL__: JSON.stringify(chatUrl),
    // Address for trial requests from the public demo; without it the "Request a trial" button is hidden.
    __CONTACT_EMAIL__: JSON.stringify(process.env.VITE_CONTACT_EMAIL ?? ''),
  },
});
