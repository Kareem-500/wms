import React from 'react';

interface StatusIndicatorProps {
  status: string;
}

/**
 * Outlined enterprise rectangular status frame matching the Intekey WMS grid aesthetic.
 * No scattered icons or decorative pulsing dots — crisp semantic borders + explicit text labels.
 */
export const StatusIndicator: React.FC<StatusIndicatorProps> = ({ status }) => {
  const s = (status || '').toLowerCase();

  let frameClass = 'text-[#6B7280] border-transparent bg-transparent px-0';

  if (
    s.includes('delivered') ||
    s.includes('closed') ||
    s.includes('approved') ||
    s.includes('completed') ||
    s.includes('received') ||
    s.includes('fully picked') ||
    s.includes('matched') ||
    s.includes('paid') ||
    s === 'picked' ||
    s === 'packed' ||
    s === 'active' ||
    s === 'valid'
  ) {
    frameClass = 'text-[#15803D] border-[#86EFAC] bg-[#F0FDF4]/60 px-2';
  } else if (
    s.includes('exception') ||
    s.includes('hold') ||
    s.includes('cancel') ||
    s.includes('reject') ||
    s.includes('returned') ||
    s.includes('wrong') ||
    s.includes('excess') ||
    s.includes('duplicate') ||
    s.includes('shortage') ||
    s.includes('variance') ||
    s.includes('frozen') ||
    s.includes('reversed') ||
    s === 'unpaid'
  ) {
    frameClass = 'text-[#B91C1C] border-[#FCA5A5] bg-[#FEF2F2]/60 px-2';
  } else if (
    s.includes('pending') ||
    s.includes('partially') ||
    s.includes('progress') ||
    s.includes('warning') ||
    s.includes('tolerance') ||
    s.includes('open')
  ) {
    frameClass = 'text-[#B45309] border-[#FCD34D] bg-[#FFFBEB]/60 px-2';
  } else if (
    s.includes('ship') ||
    s.includes('dispatch') ||
    s.includes('transit') ||
    s.includes('allocat') ||
    s.includes('ready')
  ) {
    frameClass = 'text-[#1D4ED8] border-[#93C5FD] bg-[#EFF6FF]/60 px-2';
  }

  return (
    <span
      className={`inline-flex items-center justify-center rounded-[4px] border py-0.5 text-[11px] leading-tight font-medium whitespace-nowrap ${frameClass}`}
    >
      {status || '—'}
    </span>
  );
};
