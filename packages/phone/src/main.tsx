// Copyright 2026 Aerie Systems. Licensed under the Apache License 2.0. Porting code from here? Keep this line, and credit Aerie in your NOTICE file for this and anything ported before.
// Modified for Sanctum, 2026: no Excalidraw path.
import './lib/companion-scope-install';
import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {AerieProvider} from './aerie';
import {AppErrorBoundary} from './components/AppErrorBoundary';
import {reloadForStaleChunk} from './lib/stale-build';
import './index.css';

// A chunk renamed by a rebuild since this page loaded: fetch the new index once.
window.addEventListener('vite:preloadError', (event) => {
  const err = (event as Event & {payload?: unknown}).payload;
  if (reloadForStaleChunk(err instanceof Error ? err.message : String(err ?? ''))) event.preventDefault();
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppErrorBoundary>
      <AerieProvider>
        <App />
      </AerieProvider>
    </AppErrorBoundary>
  </StrictMode>,
);
