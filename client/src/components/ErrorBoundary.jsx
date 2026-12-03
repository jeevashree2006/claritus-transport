/**
 * Catches a crash while rendering a page and shows a plain card instead of a blank screen.
 *
 *   <ErrorBoundary resetKey={location.pathname}>...</ErrorBoundary>
 *
 * A new resetKey (moving to another page) clears the error and tries again.
 */
import { Component } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button, Card } from './ui-kit';

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error('Page crashed:', error, info?.componentStack); // eslint-disable-line no-console
  }

  componentDidUpdate(prevProps) {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="loader-screen">
        <div style={{ maxWidth: 440, width: '100%', padding: 16 }}>
          <Card title="Something went wrong">
            <p style={{ marginTop: 0 }}>This page couldn’t be shown. Reload to try again, or go back to the home page.</p>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <Button icon={RefreshCw} onClick={() => window.location.reload()}>
                Reload
              </Button>
              {/* A full page load, so it works even if the router itself failed. */}
              <a href="/">Go to the home page</a>
            </div>
          </Card>
        </div>
      </div>
    );
  }
}
