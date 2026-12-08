import { Tooltip } from '@base-ui/react/tooltip';
import { useId, useState, type ReactElement, type ReactNode } from 'react';

import { cn } from '@/lib/utils';

/** 前台 Tooltip 分组上下文，使图标栏连续悬停或键盘遍历时即时切换提示。 */
export function FrontTooltipProvider({
  delay = 220,
  closeDelay = 0,
  children,
}: {
  delay?: number;
  closeDelay?: number;
  children: ReactNode;
}) {
  return (
    <Tooltip.Provider delay={delay} closeDelay={closeDelay}>
      {children}
    </Tooltip.Provider>
  );
}

/**
 * 基于 Base UI Tooltip 原语的前台提示浮层：
 * - 满足 WCAG 1.4.13（悬停/焦点显现、鼠标可移入提示、Esc 可关闭）；
 * - 同时服务于折叠侧边栏图标栏与前台图标视图书签方格，仅在 enabled=true 时挂载，禁用态零额外节点与开销。
 */
export function FrontTooltip({
  content,
  enabled = true,
  describeTrigger = false,
  side = 'right',
  align = 'center',
  sideOffset = 10,
  className,
  children,
}: {
  content: ReactNode;
  enabled?: boolean;
  describeTrigger?: boolean;
  side?: 'top' | 'bottom' | 'left' | 'right';
  align?: 'start' | 'center' | 'end';
  sideOffset?: number;
  className?: string;
  children: ReactElement;
}) {
  const tooltipId = useId();
  const [open, setOpen] = useState(false);
  const describedBy = enabled && describeTrigger && open ? tooltipId : undefined;

  return (
    <Tooltip.Root disabled={!enabled} onOpenChange={describeTrigger ? setOpen : undefined}>
      <Tooltip.Trigger aria-describedby={describedBy} render={children} />
      {enabled ? (
        <Tooltip.Portal>
          <Tooltip.Positioner
            side={side}
            align={align}
            sideOffset={sideOffset}
            className="z-50 max-w-[calc(100vw-1.5rem)]"
          >
            <Tooltip.Popup
              id={describeTrigger ? tooltipId : undefined}
              role={describeTrigger ? 'tooltip' : undefined}
              className={cn(
                'front-surface glass-surface overlay-popup inline-flex max-w-xs origin-(--transform-origin) items-center gap-1.5 rounded-lg border border-border bg-foreground px-2.5 py-1.5 text-xs font-medium text-background shadow-lg outline-none',
                className,
              )}
            >
              {content}
            </Tooltip.Popup>
          </Tooltip.Positioner>
        </Tooltip.Portal>
      ) : null}
    </Tooltip.Root>
  );
}
