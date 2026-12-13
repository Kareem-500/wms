import React from 'react';
import { Language } from '../../types';

interface PaginationBarProps {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (nextPage: number) => void;
  lang: Language;
}

export const PaginationBar: React.FC<PaginationBarProps> = ({ page, pageSize, total, onPageChange, lang }) => {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const start = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const end = Math.min(total, page * pageSize);

  return (
    <div className="no-print flex flex-wrap items-center justify-between gap-3 px-4 py-2 border-t border-[#E5E7EB] bg-[#FFFFFF] text-xs text-[#6B7280]">
      <div className="tabular-nums">
        {lang === 'ar'
          ? `عرض ${start} - ${end} من أصل ${total} سجل`
          : `Showing ${start}–${end} of ${total} records`}
      </div>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          className="px-2.5 py-1 rounded bg-[#F3F4F6] text-[#1F2937] hover:bg-[#E5E7EB] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          {lang === 'ar' ? 'السابق' : 'Prev'}
        </button>
        <span className="px-2 font-medium text-[#1F2937] tabular-nums">
          {page} / {totalPages}
        </span>
        <button
          type="button"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          className="px-2.5 py-1 rounded bg-[#F3F4F6] text-[#1F2937] hover:bg-[#E5E7EB] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          {lang === 'ar' ? 'التالي' : 'Next'}
        </button>
      </div>
    </div>
  );
};
