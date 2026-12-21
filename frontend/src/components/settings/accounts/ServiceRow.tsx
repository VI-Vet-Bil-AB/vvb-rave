"use client";

import type { ComponentType, ReactNode } from "react";

/** One service of an account: icon, name, what it does, its switch; settings below when on. */
export function ServiceRow({
  icon: Icon,
  title,
  description,
  control,
  children,
  testId,
  part,
}: {
  icon: ComponentType<{ className?: string }>;
  title: string;
  description?: ReactNode;
  control?: ReactNode;
  children?: ReactNode;
  testId?: string;
  /** The account part it is (its chip on the card leads here). */
  part?: string;
}) {
  return (
    <div className="space-y-3 p-4" data-testid={testId} data-part={part}>
      <div className="flex items-start gap-3">
        <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium">{title}</div>
          {description && <div className="mt-0.5 text-xs text-muted-foreground">{description}</div>}
        </div>
        {control && <div className="shrink-0">{control}</div>}
      </div>
      {children && <div className="space-y-3 pl-7">{children}</div>}
    </div>
  );
}
