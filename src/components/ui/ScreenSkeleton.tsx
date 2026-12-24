import React from 'react';
import { Card } from './Card';

export interface ScreenSkeletonProps {
  label?: string;
}

export const ScreenSkeleton: React.FC<ScreenSkeletonProps> = ({
  label = 'Loading view…',
}) => {
  return (
    <div
      role="status"
      aria-label={label}
      data-testid="screen-skeleton"
      className="space-y-4 py-1"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="space-y-2">
          <div className="h-5 w-36 rounded-lg bg-surface-muted-light dark:bg-surface-muted-dark motion-safe:animate-pulse" />
          <div className="h-3 w-52 rounded-md bg-surface-muted-light/70 dark:bg-surface-muted-dark/70 motion-safe:animate-pulse" />
        </div>
        <div className="h-8 w-24 rounded-full bg-surface-muted-light dark:bg-surface-muted-dark motion-safe:animate-pulse" />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {[0, 1, 2].map((i) => (
          <Card key={i} padding="md" className="space-y-2.5">
            <div className="h-3 w-20 rounded bg-surface-muted-light dark:bg-surface-muted-dark motion-safe:animate-pulse" />
            <div className="h-6 w-28 rounded-lg bg-surface-muted-light dark:bg-surface-muted-dark motion-safe:animate-pulse" />
          </Card>
        ))}
      </div>

      <Card padding="lg" className="space-y-3">
        <div className="h-4 w-44 rounded bg-surface-muted-light dark:bg-surface-muted-dark motion-safe:animate-pulse" />
        <div className="h-36 w-full rounded-2xl bg-surface-muted-light/70 dark:bg-surface-muted-dark/70 motion-safe:animate-pulse" />
      </Card>
    </div>
  );
};
