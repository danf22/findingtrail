import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { DataProvider } from './data/DataProvider';

// Clickjacking guard: the app never runs inside another site's frame. The CSP is a <meta> tag, where
// frame-ancestors is ignored, so this check stands in for it.
if (window.self !== window.top) {
  document.body.textContent = 'FindingTrail cannot be shown inside a frame. Open it in its own tab.';
} else {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <DataProvider>
        <App />
      </DataProvider>
    </StrictMode>,
  );
}
