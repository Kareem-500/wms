import React from 'react';
import { Lock } from 'lucide-react';
import { formatMoney } from '../../services/api';

interface FinancialCellProps {
  value: unknown;
  canView: boolean;
  currency?: string;
}

export const FinancialCell: React.FC<FinancialCellProps> = ({ value, canView, currency = 'EGP' }) => {
  if (!canView || value === null || value === undefined) {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-[#64748B]">
        <Lock className="w-3 h-3" />
        <span>—</span>
      </span>
    );
  }
  return <span className="tabular-nums font-medium text-[#172033]">{formatMoney(value, currency)}</span>;
};
