// Must stay the first import: Sentry has to hook fetch and errors before the app code runs.
import { Sentry } from './sentry';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('#root element missing in index.html');

// Errors thrown while rendering are caught here, reported to Sentry, and replaced by a fallback.
createRoot(root).render(
  <StrictMode>
    <Sentry.ErrorBoundary fallback={<p className="err">Something went wrong. Please reload.</p>}>
      <App />
    </Sentry.ErrorBoundary>
  </StrictMode>,
);
