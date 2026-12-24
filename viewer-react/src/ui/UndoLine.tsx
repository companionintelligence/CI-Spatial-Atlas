import { useEffect, useRef } from 'react';
import './UndoLine.css';

/** Says what was just taken away, and brings it back. */
export function UndoLine({ text, label, onUndo }: {
  text: string;
  /** What the button undoes, for a screen reader. Has to begin with "Undo". */
  label: string;
  onUndo: () => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  // The button that was pressed has gone with the row it belonged to, and the focus with it. When the
  // panel is opened again later, the focus is somewhere else and stays there.
  useEffect(() => { if (document.activeElement === document.body) button.current?.focus({ preventScroll: true }); }, []);
  return (
    <p className="undo-line">
      <span>{text}</span>
      <button ref={button} type="button" aria-label={label} onClick={onUndo}>Undo</button>
    </p>
  );
}
