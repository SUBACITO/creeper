import { Component, type ReactNode } from 'react';

/** Keeps a crash inside one panel, so unsaved work in the editor survives. */
export class PanelBoundary extends Component<{ children: ReactNode }, { error: unknown }> {
  override state = { error: null as unknown };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  override render() {
    if (this.state.error === null) return this.props.children;
    return (
      <div className="panel">
        <p className="empty" role="alert">This panel stopped working: {String(this.state.error)}</p>
        <button type="button" className="button" onClick={() => this.setState({ error: null })}>Reopen panel</button>
      </div>
    );
  }
}
