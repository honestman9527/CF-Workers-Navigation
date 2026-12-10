import { Tooltip as TooltipPrimitive } from '@base-ui/react/tooltip';
import { useId, useState, type ReactElement, type ReactNode } from 'react';

import { cn } from '@/lib/utils';

function TooltipProvider({ delay = 0, ...props }: TooltipPrimitive.Provider.Props) {
  return <TooltipPrimitive.Provider data-slot="tooltip-provider" delay={delay} {...props} />;
}

function Tooltip({ ...props }: TooltipPrimitive.Root.Props) {
  return <TooltipPrimitive.Root data-slot="tooltip" {...props} />;
}

function TooltipTrigger({ ...props }: TooltipPrimitive.Trigger.Props) {
  return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />;
}

function TooltipContent({
  className,
  side = 'top',
  sideOffset = 4,
  align = 'center',
  alignOffset = 0,
  showArrow = true,
  children,
  ...props
}: TooltipPrimitive.Popup.Props &
  Pick<TooltipPrimitive.Positioner.Props, 'align' | 'alignOffset' | 'side' | 'sideOffset'> & {
    showArrow?: boolean;
  }) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Positioner
        align={align}
        alignOffset={alignOffset}
        side={side}
        sideOffset={sideOffset}
        className="isolate z-50 max-w-[calc(100vw-1.5rem)]"
      >
        <TooltipPrimitive.Popup
          data-slot="tooltip-content"
          className={cn(
            'glass-surface overlay-popup z-50 inline-flex w-fit max-w-xs origin-(--transform-origin) items-center gap-1.5 rounded-lg border border-border bg-foreground px-2.5 py-1.5 text-xs font-medium text-background shadow-lg outline-none has-data-[slot=kbd]:pr-1.5 **:data-[slot=kbd]:relative **:data-[slot=kbd]:isolate **:data-[slot=kbd]:z-50 **:data-[slot=kbd]:rounded-sm',
            className,
          )}
          {...props}
        >
          {children}
          {showArrow ? (
            <TooltipPrimitive.Arrow className="z-50 size-2.5 translate-y-[calc(-50%-2px)] rotate-45 rounded-[2px] bg-foreground fill-foreground data-[side=bottom]:top-1 data-[side=inline-end]:top-1/2! data-[side=inline-end]:-left-1 data-[side=inline-end]:-translate-y-1/2 data-[side=inline-start]:top-1/2! data-[side=inline-start]:-right-1 data-[side=inline-start]:-translate-y-1/2 data-[side=left]:top-1/2! data-[side=left]:-right-1 data-[side=left]:-translate-y-1/2 data-[side=right]:top-1/2! data-[side=right]:-left-1 data-[side=right]:-translate-y-1/2 data-[side=top]:-bottom-2.5" />
          ) : null}
        </TooltipPrimitive.Popup>
      </TooltipPrimitive.Positioner>
    </TooltipPrimitive.Portal>
  );
}

/**
 * 前后台通用的便捷提示封装：
 * - `enabled=false` 时直接短路返回 `children`，零额外组件节点与开销；
 * - 支持 `describeTrigger`（WCAG 1.4.13 `aria-describedby` + `role="tooltip"`）。
 */
function TooltipHint({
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

  if (!enabled) return children;

  const describedBy = describeTrigger && open ? tooltipId : undefined;
  return (
    <Tooltip onOpenChange={describeTrigger ? setOpen : undefined}>
      <TooltipTrigger aria-describedby={describedBy} render={children} />
      <TooltipContent
        side={side}
        align={align}
        sideOffset={sideOffset}
        showArrow={!describeTrigger}
        id={describeTrigger ? tooltipId : undefined}
        role={describeTrigger ? 'tooltip' : undefined}
        className={className}
      >
        {content}
      </TooltipContent>
    </Tooltip>
  );
}

export { Tooltip, TooltipContent, TooltipHint, TooltipProvider, TooltipTrigger };
