import type { ReactNode } from 'react';

import { Dialog } from '@base-ui/react/dialog';
import { X } from 'lucide-react';

import { cn } from '@/lib/utils';

import { FrontButton } from './controls';

export function FrontDialog({
  open,
  onClose,
  title,
  description,
  dismissible = true,
  scrollable = true,
  maxWidthClass = 'sm:max-w-lg',
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  dismissible?: boolean;
  scrollable?: boolean;
  maxWidthClass?: string;
  children: ReactNode;
}) {
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next, details) => {
        if (!next && !dismissible) {
          details.cancel();
          return;
        }
        if (!next) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 overflow-hidden overscroll-contain bg-slate-950/45 backdrop-blur-xs transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <Dialog.Popup
          className={cn(
            'front-surface glass-surface overlay-popup fixed top-1/2 left-1/2 z-50 flex max-h-[min(85dvh,42rem)] w-[min(calc(100dvw-2rem-env(safe-area-inset-left,0px)-env(safe-area-inset-right,0px)),25rem)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-2xl border border-border bg-popover text-popover-foreground shadow-2xl outline-none sm:max-h-[88dvh] sm:w-[calc(100%-2rem)]',
            maxWidthClass,
          )}
        >
          <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border/60 px-4 pt-3.5 pb-3 sm:gap-4 sm:px-6 sm:pt-5 sm:pb-4">
            <div className="min-w-0">
              <Dialog.Title className="text-base font-semibold tracking-tight sm:text-lg">
                {title}
              </Dialog.Title>
              {description ? (
                <Dialog.Description className="mt-1 text-xs leading-5 text-muted-foreground sm:mt-1.5 sm:text-sm sm:leading-6">
                  {description}
                </Dialog.Description>
              ) : null}
            </div>
            <Dialog.Close
              disabled={!dismissible}
              render={
                <FrontButton
                  className="-mt-1 -mr-1 size-9 min-h-9 p-0 pointer-coarse:size-11 pointer-coarse:min-h-11"
                  aria-label="关闭"
                />
              }
            >
              <X aria-hidden="true" className="size-4" />
            </Dialog.Close>
          </div>
          {scrollable ? (
            <div className="scrollbar-safe scroll-shadow-y min-h-0 flex-1 overflow-y-auto overscroll-contain">
              <div className="px-4 py-3.5 sm:px-6 sm:py-5">{children}</div>
            </div>
          ) : (
            children
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
