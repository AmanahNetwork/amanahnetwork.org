import { Component } from 'react';
import * as Sentry from '@sentry/react';

/** @typedef {{ children: import('react').ReactNode }} ErrorBoundaryProps */
/** @typedef {{ hasError: boolean }} ErrorBoundaryState */
/** @extends {Component<ErrorBoundaryProps, ErrorBoundaryState>} */
export default class ErrorBoundary extends Component {
  /** @param {ErrorBoundaryProps} props */
  constructor(props) {
    super(props);
    /** @type {ErrorBoundaryState} */
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  /**
   * @param {Error} error
   * @param {import('react').ErrorInfo} info
   */
  componentDidCatch(error, info) {
    console.error('UI ErrorBoundary caught:', error?.message || error, info?.componentStack);
    Sentry.captureException(error, {
      extra: { componentStack: info?.componentStack || '' }
    });
  }

  handleReload = () => {
    this.setState({ hasError: false });
    window.location.assign('/');
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-white p-6 font-mono">
          <div className="max-w-md w-full border-2 border-black p-8 shadow-[8px_8px_0px_0px_rgba(0,0,0,1)]">
            <h1 className="text-2xl font-black uppercase text-[#284D3D] mb-3">
              Something Went Wrong
            </h1>
            <p className="text-sm text-gray-600 mb-6">
              An unexpected display error occurred. Please return home and try again.
            </p>
            <button
              type="button"
              onClick={this.handleReload}
              className="w-full bg-black text-white py-3 font-bold uppercase tracking-wider hover:bg-[#284D3D] transition-colors"
            >
              Return Home
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
