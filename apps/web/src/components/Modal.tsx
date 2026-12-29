import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { CloseIcon } from './Icons';
import './ui.css';

export interface ModalProps {
  title: string;
  onClose: () => void;
  /** While something is being saved the dialog stays. */
  busy?: boolean;
  children: ReactNode;
}

/** The native modal dialog brings the focus trap and the inert page behind it. */
export function Modal({ title, onClose, busy = false, children }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useLayoutEffect(() => {
    const dialog = ref.current!;
    const opener = document.activeElement as HTMLElement | null;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    return () => {
      dialog.close();
      opener?.focus();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className="modal"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      // Taken here: after a first one the browser may close on a second Escape without asking `onCancel`.
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.preventDefault();
        if (!busy) onClose();
      }}
      // The browser can close it on its own (second Escape). An event from our own close() finds it open again.
      onClose={() => {
        if (!ref.current?.open) onClose();
      }}
    >
      <header className="modal-header">
        <h2 id={titleId} className="modal-title">
          {title}
        </h2>
        <button type="button" className="icon-btn" aria-label="Close" disabled={busy} onClick={onClose}>
          <CloseIcon />
        </button>
      </header>
      {children}
    </dialog>
  );
}
