import React from 'react';

interface SpinnerProps {
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
  label?: string;
}

const SIZE_MAP: Record<NonNullable<SpinnerProps['size']>, string> = {
  xs: 'w-3.5 h-3.5 border-[1.75px]',
  sm: 'w-4 h-4 border-2',
  md: 'w-6 h-6 border-2',
  lg: 'w-9 h-9 border-[3px]',
};

export const Spinner: React.FC<SpinnerProps> = ({ size = 'md', className = '', label = 'Processing' }) => (
  <span
    role="status"
    aria-label={label}
    className={`inline-block rounded-full border-slate-200 border-t-slate-800 animate-spin shrink-0 ${SIZE_MAP[size]} ${className}`}
  />
);

export const ButtonSpinner: React.FC<{ light?: boolean; className?: string }> = ({ light = true, className = '' }) => (
  <span
    role="status"
    aria-label="Submitting"
    className={`inline-block w-3.5 h-3.5 rounded-full border-2 animate-spin shrink-0 ${
      light ? 'border-white/30 border-t-white' : 'border-slate-300 border-t-slate-800'
    } ${className}`}
  />
);

export const FullPageLoader: React.FC<{ minHeightClass?: string }> = ({ minHeightClass = 'min-h-screen' }) => (
  <div className={`${minHeightClass} w-full flex items-center justify-center bg-[#F8FAFC]`}>
    <div className="flex items-center justify-center p-4 rounded-xl bg-white border border-[#E2E8F0] shadow-xs">
      <Spinner size="lg" />
    </div>
  </div>
);

export const CenteredSpinner: React.FC<{ size?: SpinnerProps['size']; className?: string }> = ({
  size = 'md',
  className = 'py-12',
}) => (
  <div className={`w-full flex items-center justify-center ${className}`}>
    <Spinner size={size} />
  </div>
);

export const TableSkeleton: React.FC<{ rows?: number; cols?: number; standalone?: boolean }> = ({
  rows = 6,
  cols = 6,
  standalone = false,
}) => {
  if (standalone) {
    return (
      <div className="w-full divide-y divide-[#E2E8F0] animate-pulse" aria-busy="true" aria-label="Loading records">
        {Array.from({ length: rows }).map((_, rIdx) => (
          <div key={rIdx} className="grid gap-4 px-4 py-3" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
            {Array.from({ length: cols }).map((__, cIdx) => (
              <div key={cIdx} className="h-3.5 rounded bg-slate-200/80" />
            ))}
          </div>
        ))}
      </div>
    );
  }
  return (
    <>
      {Array.from({ length: rows }).map((_, rIdx) => (
        <tr key={rIdx} className="animate-pulse" aria-busy="true">
          {Array.from({ length: cols }).map((__, cIdx) => (
            <td key={cIdx} className="px-4 py-3">
              <div className="h-3.5 rounded bg-slate-200/80 w-full" />
            </td>
          ))}
        </tr>
      ))}
    </>
  );
};

export const CardSkeleton: React.FC<{ count?: number }> = ({ count = 4 }) => (
  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 animate-pulse" aria-busy="true" aria-label="Loading metrics">
    {Array.from({ length: count }).map((_, idx) => (
      <div key={idx} className="bg-white border border-[#E2E8F0] rounded-xl p-4 space-y-2.5">
        <div className="h-3 w-24 rounded bg-slate-200" />
        <div className="h-6 w-16 rounded bg-slate-200" />
      </div>
    ))}
  </div>
);
