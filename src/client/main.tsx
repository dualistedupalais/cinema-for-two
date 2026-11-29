import { render } from 'preact';
import { App } from './app/App';
import { parseRoute } from './app/actions';
import './ui/styles.css';

parseRoute();

const root = document.getElementById('app');
if (root) render(<App />, root);
