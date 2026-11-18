/**
 * One routed screen that throws takes only itself down: this catches it, shows a small card in the skin's own plate, and tells the server once
 * (POST /api/client-errors) which route and what message. The rail, the header and every other screen stay as they were.
 */
import React from 'react';
import { Link } from 'react-router-dom';
import { reportClientError } from '../lib/clientErrors';

/** The plate is the skins' own Home card (`.home-card`), so every skin draws it in its own cloth, paper and frame; this adds only layout. */
export function RouteErrorCard() {
  return (
    <div className="route-error-wrap">
      <div className="home-card route-error-card" role="alert">
        <h2 className="route-error-title">This screen hit a problem.</h2>
        <div className="route-error-actions">
          <button type="button" className="route-error-btn" onClick={() => window.location.reload()}>Reload</button>
          <Link className="route-error-btn" to="/home">Back to Home</Link>
        </div>
      </div>
      <style>{`
        .route-error-wrap { display: flex; align-items: flex-start; justify-content: center; padding: 2rem 1rem; box-sizing: border-box; }
        /* The plate's own ink (the Home card sets it in HomeView's CSS, which is not loaded on other screens). */
        .route-error-card { width: min(26rem, 100%); padding: 0.9rem 1.2rem 1.1rem; color: var(--surface-panel-text); }
        .route-error-title { margin: 0 0 0.9rem; font-size: 1.05rem; font-weight: 600; color: inherit; }
        .route-error-actions { display: flex; flex-wrap: wrap; gap: 0.6rem; }
        .route-error-btn {
          display: inline-flex; align-items: center; min-height: 40px; padding: 0 0.9rem; box-sizing: border-box;
          font: inherit; font-size: 0.875rem; color: inherit; text-decoration: none; cursor: pointer;
          background: transparent; border: 1px solid var(--skin-trim, var(--text-secondary)); border-radius: 4px;
        }
        .route-error-btn:focus-visible { outline: 2px solid var(--skin-trim, var(--text-secondary)); outline-offset: 2px; }
      `}</style>
    </div>
  );
}

interface Props { route: string; children?: React.ReactNode }
interface State { error: Error | null }

export class RouteErrorBoundary extends React.Component<Props, State> {
  state: State = { error: null };
  private reported = new WeakSet<object>();

  static getDerivedStateFromError(error: Error): State { return { error }; }

  componentDidCatch(error: Error): void {
    // React may call this again for the same error (strict mode, a retry): one report per error.
    const key: object = error && typeof error === 'object' ? error : this;
    if (this.reported.has(key)) return;
    this.reported.add(key);
    reportClientError(error, this.props.route);
  }

  render(): React.ReactNode {
    return this.state.error ? <RouteErrorCard /> : this.props.children;
  }
}
