import { Component, type ReactNode } from 'react';

/** Without it, a screen that fails would leave the whole tablet blank, also the kitchen. */
export class ScreenBoundary extends Component<{ children: ReactNode }, { hasFailed: boolean }> {
  override state = { hasFailed: false };

  static getDerivedStateFromError(): { hasFailed: boolean } {
    return { hasFailed: true };
  }

  override render(): ReactNode {
    if (!this.state.hasFailed) {
      return this.props.children;
    }
    return (
      <div className="notice" role="alert">
        <p>Esta pantalla falló. Recarga el panel para volver a usarla.</p>
        <button
          type="button"
          onClick={() => {
            window.location.reload();
          }}
        >
          Recargar
        </button>
      </div>
    );
  }
}
