import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {ErrorBoundary} from './components/ErrorBoundary.tsx';
import './index.css';

// Suppress benign Chromium ResizeObserver loop notifications triggered during rapid panel resizing
// (all real runtime errors continue to propagate normally).
window.addEventListener(
  'error',
  (event) => {
    const msg = event.message || '';
    if (
      msg === 'ResizeObserver loop completed with undelivered notifications.' ||
      msg === 'ResizeObserver loop limit exceeded'
    ) {
      event.stopImmediatePropagation();
      event.preventDefault();
    }
  },
  true
);

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
