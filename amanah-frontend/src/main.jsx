import './index.css';
import React from 'react';
import ReactDOM from 'react-dom/client';
import * as Sentry from '@sentry/react';
import App from './App';
import orgConfig from './config/orgConfig';

document.title = orgConfig.name;
document.documentElement.style.setProperty('--org-primary', orgConfig.primaryColor);
document.documentElement.style.setProperty('--org-accent', orgConfig.accentColor);

const sentryDsn = (import.meta.env.VITE_SENTRY_DSN || '').trim();
if (sentryDsn) {
  const environment = (
    import.meta.env.VITE_SENTRY_ENV ||
    import.meta.env.MODE ||
    'production'
  ).trim();
  const release = (import.meta.env.VITE_SENTRY_RELEASE || '').trim();
  Sentry.init({
    dsn: sentryDsn,
    environment,
    ...(release ? { release } : {}),
    tracesSampleRate: 0.1
  });
}

const rootEl = document.getElementById('root');
if (rootEl) {
  ReactDOM.createRoot(rootEl).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}
