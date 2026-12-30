import { Component, type ReactNode } from 'react';
import { PartNotLoaded } from '../lib/load-part';
import '../views/WorkspaceShell.css';
import './ui.css';

interface Props {
  children: ReactNode;
  /** A change of it ends the error: somebody went elsewhere. */
  resetKey?: string;
  /** What stays around the error page, such as the frame with the rail. */
  frame?: (page: ReactNode) => ReactNode;
}

interface State {
  error: Error | null;
  resetKey?: string;
}

/** Shows a calm page where drawing failed, in place of an empty window. */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null, resetKey: this.props.resetKey };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  static getDerivedStateFromProps({ resetKey }: Props, state: State): State | null {
    return resetKey === state.resetKey ? null : { error: null, resetKey };
  }

  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const notLoaded = error instanceof PartNotLoaded;
    const page = (
      <div className="workspace-stage">
        <section className="workspace-card" role="alert">
          <h1 className="workspace-title">Something went wrong</h1>
          <p className="workspace-copy">
            {notLoaded ? 'A part of the page could not be loaded.' : 'This page could not be shown.'}
          </p>
          <button
            type="button"
            className="btn btn--primary"
            // A failed import is kept by the browser and by `lazy`: only a reload asks again.
            onClick={() => (notLoaded ? window.location.reload() : this.setState({ error: null }))}
          >
            Try again
          </button>
          {/* A full load: it also works when the router is what broke. */}
          <a className="btn" href="/">
            Back to Spaces
          </a>
        </section>
      </div>
    );
    return this.props.frame ? this.props.frame(page) : page;
  }
}
