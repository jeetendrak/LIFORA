import React from 'react';
import { RotateCcw, Search, X } from 'lucide-react';

export interface FilterSelectConfig {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}

interface SearchFilterBarProps {
  searchValue: string;
  onSearchChange: (value: string) => void;
  searchPlaceholder: string;
  filters?: FilterSelectConfig[];
  totalCount: number;
  filteredCount: number;
  itemLabel?: string;
  onReset?: () => void;
  rightSlot?: React.ReactNode;
}

export function SearchFilterBar({
  searchValue,
  onSearchChange,
  searchPlaceholder,
  filters = [],
  totalCount,
  filteredCount,
  itemLabel = 'records',
  onReset,
  rightSlot,
}: SearchFilterBarProps) {
  const hasActiveFilter =
    searchValue.trim().length > 0 || filters.some((f) => f.value !== 'all' && f.value !== '');

  const handleClear = () => {
    onSearchChange('');
    for (const f of filters) {
      f.onChange('all');
    }
    if (onReset) onReset();
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50/80 border border-slate-200 rounded-xl p-3">
      <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[240px]">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchValue}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
            className="w-full pl-8 pr-8 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
          />
          {searchValue && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {filters.map((filter) => (
          <select
            key={filter.id}
            aria-label={filter.label}
            value={filter.value}
            onChange={(e) => filter.onChange(e.target.value)}
            className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white text-slate-700 font-medium focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
          >
            {filter.options.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        ))}

        {hasActiveFilter && (
          <button
            type="button"
            onClick={handleClear}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg whitespace-nowrap"
          >
            <RotateCcw className="w-3 h-3" />
            Reset
          </button>
        )}
      </div>

      <div className="flex items-center gap-3 shrink-0">
        <span className="text-[11px] font-mono text-slate-500 tabular-nums">
          {hasActiveFilter
            ? `Showing ${filteredCount} of ${totalCount} ${itemLabel}`
            : `${totalCount} ${itemLabel}`}
        </span>
        {rightSlot}
      </div>
    </div>
  );
}
