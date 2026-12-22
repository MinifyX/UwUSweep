/**
 * Where the page starts: the stylesheets (bundled, never fetched), the
 * appearance onto <html> before the first paint, Nyu's poses, then React.
 */

import './styles/index.css';

import { loadNyuPoses } from '@uwusuite/design';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { applyAppearance } from './lib/settings';

applyAppearance();

// Nyu's painted poses are private: only the release build fills /nyu/ (the
// nyu-assets action). Without them the app simply shows no Nyu.
void loadNyuPoses('/nyu/', { app: 'box' });

// `pnpm dev` in a plain browser: a pretend Rust side. Never in a build.
if (import.meta.env.DEV && !('__TAURI_INTERNALS__' in window)) await import('./lib/mock');

const container = document.getElementById('root');
if (!container) throw new Error('#root is missing from index.html');

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
