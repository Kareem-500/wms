import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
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
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t border-[#E5E7EB] bg-[#FFFFFF] text-xs text-[#64748B]">
      <div className="tabular-nums">
        {lang === 'ar'
          ? `عرض ${start} - ${end} من أصل ${total} سجل`
          : `Showing ${start}–${end} of ${total} records`}
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-[#E5E7EB] bg-[#FFFFFF] text-[#172033] hover:bg-[#F7F8FA] disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          <span>{lang === 'ar' ? 'السابق' : 'Prev'}</span>
        </button>
        <span className="px-2 font-medium text-[#172033] tabular-nums">
          {page} / {totalPages}
        </span>
        <button
          type="button"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-[#E5E7EB] bg-[#FFFFFF] text-[#172033] hover:bg-[#F7F8FA] disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <span>{lang === 'ar' ? 'التالي' : 'Next'}</span>
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
