// Transient notices (residue *Banner placement*): Radix toasts under the toolbar at the window's middle, clear of
// the message box and its Send, or on the Fleet page at its bottom left, clear of its blocks' heads and of a session's
// status and its acts; gone after six seconds
// (paused while hovered or while the window is in the background, Radix's rule). Acting on a toast dismisses it; the
// attention fallback toast (`attention/navigation.ts`) opens its session that way.
import { Toast } from 'radix-ui';
import { useShallow } from 'zustand/react/shallow';
import { useLayout } from '../stores/layout';
import { useNotices } from '../stores/notices';
import { LEVEL_EDGE } from './BannerHost';
import { useShellGeometry } from './shell-view';

export const TOAST_DURATION_MS = 6000;

export function ToastHost() {
  const toasts = useNotices(useShallow((s) => s.notices.filter((n) => n.kind === 'toast')));
  const held = useNotices((s) => s.toastHolds > 0);
  const fleet = useLayout((s) => s.destination?.kind === 'taskBoard');
  const { sidebar } = useShellGeometry();
  const dismiss = (id: string) => useNotices.getState().dismiss(id);
  // A pane's hold keeps notices in the store without mounting their timeout. When released,
  // each toast gets its full readable duration; persistent banners are a separate host.
  if (held) return null;
  return (
    <Toast.Provider duration={TOAST_DURATION_MS} swipeDirection={fleet ? 'down' : 'up'}>
      {toasts.map((notice) => (
        <Toast.Root
          key={notice.id}
          open
          duration={notice.durationMs} // C11: a toast's own duration, else the provider's
          onOpenChange={(open) => !open && dismiss(notice.id)}
          className={`flex w-80 items-start gap-2 rounded-md border border-l-2 border-border-strong bg-bg-overlay px-3 py-2 text-ui text-fg ${LEVEL_EDGE[notice.level]}`}
        >
          <Toast.Description className="min-w-0 flex-1 [overflow-wrap:anywhere]">{notice.text}</Toast.Description>
          {notice.actions.map((action) => (
            <Toast.Action
              key={action.label}
              altText={action.label}
              onClick={action.run}
              className="shrink-0 rounded-sm px-2 py-0.5 text-ui-sm text-accent outline-accent hover:bg-bg-hover focus-visible:outline-2"
            >
              {action.label}
            </Toast.Action>
          ))}
          {notice.dismissible && (
            <Toast.Close
              aria-label="Dismiss"
              className="shrink-0 rounded-sm px-1.5 text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2"
            >
              <span aria-hidden>×</span>
            </Toast.Close>
          )}
        </Toast.Root>
      ))}
      {/* E4a: data-toast-viewport marks where the browser's cover watch finds the toasts that can sit over a pane. P3-F
          (F-shell): over a page, the toasts are hidden while the DOM route takes a mark-up still (markup/surface.ts). */}
      <Toast.Viewport data-toast-viewport="" data-markup-occluder="" label="Notifications ({hotkey})" style={fleet ? { left: sidebar + 16 } : undefined} className={`absolute z-40 flex flex-col gap-2 outline-none ${fleet ? 'bottom-4' : 'top-[calc(var(--toolbar-h)+12px)] left-1/2 -translate-x-1/2'}`} />
    </Toast.Provider>
  );
}
