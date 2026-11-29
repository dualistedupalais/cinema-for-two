import { render } from 'preact';
import { App } from './app/App';
import { parseRoute } from './app/actions';
import './ui/styles.css';

parseRoute();

// §12.4: the SW applies a new version only at the next app launch (no auto-reload).
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  });
}

const root = document.getElementById('app');
if (root) render(<App />, root);
