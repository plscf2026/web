import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  History,
  RefreshCw,
  Search,
  XCircle,
} from 'lucide-react';
import { UnifiedExportHistoryEntry } from '../../../types/unifiedIdCardExport';

interface UnifiedExportHistoryPanelProps {
  entries: UnifiedExportHistoryEntry[];
  isLoading: boolean;
  onRefresh: () => void;
}

export const UnifiedExportHistoryPanel: React.FC<UnifiedExportHistoryPanelProps> = ({
  entries,
  isLoading,
  onRefresh,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'SUCCESS' | 'FAILED'>('ALL');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((e) => {
      if (statusFilter !== 'ALL' && e.status !== statusFilter) return false;
      if (!q) return true;
      return (
        e.exportedBy.toLowerCase().includes(q) ||
        e.selectedYears.toLowerCase().includes(q) ||
        e.selectedCategories.toLowerCase().includes(q) ||
        e.serialRange.toLowerCase().includes(q) ||
        e.pdfLayout.toLowerCase().includes(q)
      );
    });
  }, [entries, search, statusFilter]);

  return (
    <div className="bg-white rounded-2xl p-5 sm:p-6 border border-slate-200 shadow-xs space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
            <History className="w-4 h-4 text-emerald-600" />
            <span>ID Card Export History</span>
          </h3>
          <p className="text-xs text-slate-500">
            Audit trail of unified PDF and batch ID card exports recorded in Supabase.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search user, year, serial..."
              className="pl-8 pr-3 py-1.5 rounded-xl border border-slate-300 text-xs bg-white"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as any)}
            className="px-2.5 py-1.5 rounded-xl border border-slate-300 text-xs font-bold bg-white"
          >
            <option value="ALL">All Status</option>
            <option value="SUCCESS">Success</option>
            <option value="FAILED">Failed</option>
          </select>
          <button
            type="button"
            onClick={onRefresh}
            disabled={isLoading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-700 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="py-10 text-center text-xs text-slate-400 bg-slate-50 rounded-xl border border-slate-200">
          No export history entries found.
        </div>
      ) : (
        <div className="overflow-x-auto border border-slate-200 rounded-xl">
          <table className="w-full text-xs">
            <thead className="bg-slate-900 text-white text-[10px] uppercase">
              <tr>
                <th className="text-left px-3 py-2.5">Date &amp; Time</th>
                <th className="text-left px-3 py-2.5">Exported By</th>
                <th className="text-left px-3 py-2.5">Year</th>
                <th className="text-left px-3 py-2.5">Categories</th>
                <th className="text-right px-3 py-2.5">Cards</th>
                <th className="text-left px-3 py-2.5">Serial Range</th>
                <th className="text-left px-3 py-2.5">Size &amp; Layout</th>
                <th className="text-center px-3 py-2.5">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((entry) => (
                <tr key={entry.id} className="hover:bg-slate-50">
                  <td className="px-3 py-2.5 whitespace-nowrap text-slate-600">
                    {new Date(entry.timestamp).toLocaleString()}
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="font-bold text-slate-900">{entry.exportedBy}</div>
                    <div className="text-[10px] text-slate-400 uppercase">{entry.userRole}</div>
                  </td>
                  <td className="px-3 py-2.5 font-mono font-bold text-slate-800">
                    {entry.selectedYears}
                  </td>
                  <td className="px-3 py-2.5 text-slate-700">{entry.selectedCategories}</td>
                  <td className="px-3 py-2.5 text-right font-black tabular-nums text-slate-900">
                    {entry.cardCount}
                  </td>
                  <td className="px-3 py-2.5 font-mono text-amber-800 font-bold">
                    {entry.serialRange}
                  </td>
                  <td className="px-3 py-2.5 text-slate-600">
                    <div>{entry.cardSizeLabel}</div>
                    <div className="text-[10px] text-slate-400">{entry.pdfLayout}</div>
                  </td>
                  <td className="px-3 py-2.5 text-center">
                    {entry.status === 'SUCCESS' ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold text-[10px]">
                        <CheckCircle2 className="w-3 h-3" />
                        SUCCESS
                      </span>
                    ) : (
                      <div className="inline-flex flex-col items-center gap-0.5">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 font-bold text-[10px]">
                          <XCircle className="w-3 h-3" />
                          FAILED
                        </span>
                        {entry.failureDetails && (
                          <span className="text-[10px] text-rose-700 max-w-[180px] truncate" title={entry.failureDetails}>
                            {entry.failureDetails}
                          </span>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
