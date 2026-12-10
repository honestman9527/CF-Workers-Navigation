import type { ReactNode } from 'react';

import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

/**
 * 前后台统一对话框外壳：受控 open/onClose，内置标准可见头部（标题、可选说明与关闭按钮），
 * 消除 sr-only 与手写 h2 双标题冲突。
 */
export function DialogPanel({
  open,
  onClose,
  children,
  size = 'md',
  dismissible = true,
  scrollable = true,
  title,
  description,
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  size?: 'md' | 'lg' | 'xl';
  dismissible?: boolean;
  scrollable?: boolean;
  title: string;
  description?: string;
}) {
  const sizeClass = size === 'lg' ? 'sm:max-w-xl' : size === 'xl' ? 'sm:max-w-2xl' : 'sm:max-w-lg';

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen, eventDetails) => {
        if (!nextOpen && !dismissible) {
          eventDetails.cancel();
          return;
        }
        if (!nextOpen) {
          onClose();
        }
      }}
    >
      <DialogContent
        showCloseButton={dismissible}
        className={cn(
          'flex max-h-[min(86dvh,44rem)] flex-col gap-0 overflow-hidden rounded-2xl border-border/60 p-0 shadow-xl sm:max-h-[min(92dvh,100%)]',
          sizeClass,
        )}
      >
        <div className="shrink-0 border-b border-border/60 px-4 pt-3.5 pr-12 pb-3 sm:px-6 sm:pt-5 sm:pb-4">
          <DialogTitle className="font-display text-base font-semibold tracking-tight sm:text-lg">
            {title}
          </DialogTitle>
          {description ? (
            <DialogDescription className="mt-1 text-xs leading-5 sm:mt-1.5 sm:text-sm sm:leading-6">
              {description}
            </DialogDescription>
          ) : null}
        </div>
        {scrollable ? (
          <div className="scrollbar-safe scroll-shadow-y min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <div className="px-4 py-3.5 sm:px-6 sm:py-5">{children}</div>
          </div>
        ) : (
          children
        )}
      </DialogContent>
    </Dialog>
  );
}
