import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
// Amplify sets these two variables on every deployment build; they are inlined at build time
// (the SDK env helper is server-only). The publishable key is safe for browsers: it grants `anon` under RLS.
export default defineConfig({
  plugins: [react()],
  define: {
    __BACKEND_URL__: JSON.stringify(process.env.AMPLIFY_BACKEND_URL ?? ''),
    __BACKEND_KEY__: JSON.stringify(process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY ?? ''),
  },
});
