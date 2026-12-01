import { useEffect, useRef } from 'react';
import { useComposer, useComposerView } from '@get-bb/plugin-sdk/app';

/** Observe this composer's attachments without changing or submitting its draft. */
export function ComposerAttachmentFocus() {
  const composer = useComposer();
  const view = useComposerView();
  const scopeKey = JSON.stringify(view.scope);
  const count = view.draft.attachmentCount;
  const previous = useRef({ scopeKey, count });
  const currentComposer = useRef(composer);
  currentComposer.current = composer;

  useEffect(() => {
    const before = previous.current;
    previous.current = { scopeKey, count };
    // Restoring a draft, switching chats, removing files and sending are not additions.
    if (before.scopeKey !== scopeKey || count <= before.count || view.run.isSubmitting) return;
    const frame = requestAnimationFrame(() => {
      if (document.visibilityState !== 'visible' || !document.hasFocus()) return;
      const focused = document.activeElement;
      // Do not move a caret while the user is already writing, including in another field.
      if (focused instanceof HTMLElement && (focused.isContentEditable ||
          focused instanceof HTMLTextAreaElement ||
          focused instanceof HTMLInputElement && focused.type !== 'file')) return;
      currentComposer.current.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [scopeKey, count, view.run.isSubmitting]);

  return null;
}
