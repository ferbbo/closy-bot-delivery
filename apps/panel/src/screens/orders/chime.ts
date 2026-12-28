/** Two notes, twice: high enough to be heard over the kitchen. */
const NOTES = [
  { hertz: 880, at: 0 },
  { hertz: 1_175, at: 0.18 },
  { hertz: 880, at: 0.5 },
  { hertz: 1_175, at: 0.68 },
];
const NOTE_SECONDS = 0.35;

/** How long the browser may take to start the sound, before calling it blocked. */
const START_LIMIT_MS = 1_000;

/**
 * The bell of the orders. A browser gives no sound to a page that nobody has touched since it
 * opened, so it starts with the first touch, on any screen. Until then, somebody has to be told.
 */
class Chime {
  private context: AudioContext | null = null;
  private isMuted = false;
  /** Something rang before there was sound. Once is enough, whatever it was. */
  private isOwed = false;
  private readonly listeners = new Set<() => void>();

  readonly isBlocked = (): boolean => this.isMuted;

  readonly subscribe = (onChange: () => void): (() => void) => {
    this.listeners.add(onChange);
    this.context ??= this.open();
    return () => {
      this.listeners.delete(onChange);
    };
  };

  readonly ring = (): void => {
    const { context } = this;
    if (context?.state !== 'running') {
      this.isOwed = true;
      return;
    }
    this.isOwed = false;
    for (const { hertz, at } of NOTES) {
      const start = context.currentTime + at;
      const note = context.createOscillator();
      const volume = context.createGain();
      note.type = 'triangle';
      note.frequency.value = hertz;
      volume.gain.setValueAtTime(0.6, start);
      volume.gain.exponentialRampToValueAtTime(0.001, start + NOTE_SECONDS);
      note.connect(volume).connect(context.destination);
      note.start(start);
      note.stop(start + NOTE_SECONDS);
    }
  };

  /** It stays for as long as the page: signing in again does not need another touch. */
  private open(): AudioContext {
    const context = new AudioContext();
    const update = () => {
      this.isMuted = context.state !== 'running';
      if (this.isOwed) {
        this.ring();
      }
      for (const listener of [...this.listeners]) {
        listener();
      }
    };
    const start = () => {
      if (context.state !== 'running') {
        // It is refused before a touch, and then the next one tries again.
        context.resume().catch(() => undefined);
      }
    };
    context.addEventListener('statechange', update);
    window.setTimeout(update, START_LIMIT_MS);
    for (const touch of ['click', 'keydown']) {
      window.addEventListener(touch, start, { capture: true });
    }
    // A tablet may take the sound away while it shows something else.
    document.addEventListener('visibilitychange', start);
    return context;
  }
}

export const chime = new Chime();
