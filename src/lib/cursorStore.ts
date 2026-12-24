import type { CursorInfo } from "../editor";

type Listener = () => void;

/**
 * Cursor positions live outside React state so caret movement and typing do not
 * re-render the whole workspace; only the status bar subscribes.
 */
export class CursorStore {
  private cursors = new Map<string, CursorInfo>();
  private listeners = new Set<Listener>();

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  get(id: string | null): CursorInfo | undefined {
    return id ? this.cursors.get(id) : undefined;
  }

  set(id: string, cursor: CursorInfo): void {
    const previous = this.cursors.get(id);
    if (
      previous &&
      previous.line === cursor.line &&
      previous.col === cursor.col &&
      previous.selectedChars === cursor.selectedChars
    ) {
      return;
    }
    this.cursors.set(id, cursor);
    this.notify();
  }

  setMany(entries: Record<string, CursorInfo>): void {
    let changed = false;
    for (const [id, cursor] of Object.entries(entries)) {
      this.cursors.set(id, cursor);
      changed = true;
    }
    if (changed) this.notify();
  }

  delete(id: string): void {
    if (this.cursors.delete(id)) this.notify();
  }

  private notify(): void {
    this.listeners.forEach((listener) => listener());
  }
}
