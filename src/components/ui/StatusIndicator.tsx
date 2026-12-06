import React from 'react';
import { AlertCircle, CheckCircle2, Clock, PackageCheck, Truck, XCircle } from 'lucide-react';

interface StatusIndicatorProps {
  status: string;
}

export const StatusIndicator: React.FC<StatusIndicatorProps> = ({ status }) => {
  const s = (status || '').toLowerCase();

  let colorClass = 'text-[#64748B]';
  let dotClass = 'bg-[#94A3B8]';
  let Icon = Clock;

  if (
    s.includes('delivered') ||
    s.includes('closed') ||
    s.includes('approved') ||
    s.includes('completed') ||
    s.includes('received') ||
    s.includes('paid') ||
    s === 'active' ||
    s === 'valid'
  ) {
    colorClass = 'text-[#16A34A]';
    dotClass = 'bg-[#16A34A]';
    Icon = CheckCircle2;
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
    s === 'unpaid'
  ) {
    colorClass = 'text-[#DC2626]';
    dotClass = 'bg-[#DC2626]';
    Icon = s.includes('cancel') || s.includes('wrong') ? XCircle : AlertCircle;
  } else if (
    s.includes('pending') ||
    s.includes('partially') ||
    s.includes('progress') ||
    s.includes('warning')
  ) {
    colorClass = 'text-[#D97706]';
    dotClass = 'bg-[#D97706]';
    Icon = Clock;
  } else if (s.includes('ship') || s.includes('dispatch') || s.includes('transit')) {
    colorClass = 'text-[#2563EB]';
    dotClass = 'bg-[#2563EB]';
    Icon = Truck;
  } else if (s.includes('pack') || s.includes('pick') || s.includes('allocat')) {
    colorClass = 'text-[#2563EB]';
    dotClass = 'bg-[#2563EB]';
    Icon = PackageCheck;
  }

  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${colorClass}`}>
      <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${dotClass}`} aria-hidden="true" />
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{status}</span>
    </span>
  );
};
