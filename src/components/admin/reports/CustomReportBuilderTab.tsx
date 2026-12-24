import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Users,
  CalendarRange,
  CreditCard,
  Shirt,
  Wallet,
  HeartHandshake,
  Receipt,
  CheckCircle2,
  Download,
  Eye,
  CheckSquare,
  Square,
  RefreshCw,
  Loader2,
  FileText,
  AlertCircle,
  Check,
  Sparkles,
} from 'lucide-react';
import {
  DonationRecord,
  DressDistributionRecord,
  RegistrationRecord,
} from '../../../types';
import {
  ALL_REPORT_SECTION_IDS,
  CustomReportDataset,
  GeneratedCustomReportPdf,
  REPORT_SECTIONS,
  ReportSectionId,
} from '../../../types/customReport';
import {
  buildCustomReportTitle,
  canExportCustomReport,
  getOrderedSelectedSections,
  getReportMode,
} from '../../../utils/customReportBuilder';
import {
  fetchCustomReportDataset,
  loadSchoolLogoDataUrl,
} from '../../../services/customReportService';
import {
  generateCustomReportPdf,
  PdfLogoAsset,
} from '../../../services/customReportPdfGenerator';
import { GuardianBookingRecord } from '../../../utils/guardianBookingsView';
import { formatBdtAmount } from '../../../utils/centralFinanceRules';
import { CustomReportPreviewModal } from './CustomReportPreviewModal';

interface CustomReportBuilderTabProps {
  selectedYear: number;
  currentAdminRole?: string | null;
  adminName?: string;
  registrations: RegistrationRecord[];
  donations: DonationRecord[];
  guardians: GuardianBookingRecord[];
  dressDistributions: DressDistributionRecord[];
  onExportRegistrationsCsv: () => void;
  onExportDonationsCsv: () => void;
}

const SECTION_ICONS: Record<ReportSectionId, React.ComponentType<{ className?: string }>> = {
  registration_overview: Users,
  batch_year_registration: CalendarRange,
  id_card_statistics: CreditCard,
  tshirt_distribution: Shirt,
  finance_revenue_overview: Wallet,
  donation_report: HeartHandshake,
  expense_report: Receipt,
  payment_status_report: CheckCircle2,
};

const QUICK_PRESETS: Array<{ label: string; sections: ReportSectionId[] }> = [
  { label: 'ID Card Only', sections: ['id_card_statistics'] },
  { label: 'Finance Only', sections: ['finance_revenue_overview'] },
  { label: 'T-Shirt Only', sections: ['tshirt_distribution'] },
  { label: 'Finance + ID Card', sections: ['finance_revenue_overview', 'id_card_statistics'] },
  { label: 'Complete Report', sections: ALL_REPORT_SECTION_IDS },
];

const fmtInt = (n: number | null | undefined) => Number(n ?? 0).toLocaleString('en-IN');

export const CustomReportBuilderTab: React.FC<CustomReportBuilderTabProps> = ({
  selectedYear,
  currentAdminRole,
  adminName = 'Super Admin',
  registrations,
  donations,
  guardians,
  dressDistributions,
  onExportRegistrationsCsv,
  onExportDonationsCsv,
}) => {
  const [selectedIds, setSelectedIds] = useState<ReportSectionId[]>([
    'registration_overview',
    'finance_revenue_overview',
  ]);
  const [dataset, setDataset] = useState<CustomReportDataset | null>(null);
  const [logoAsset, setLogoAsset] = useState<PdfLogoAsset | null>(null);
  const [isLoadingData, setIsLoadingData] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [isGeneratingPdf, setIsGeneratingPdf] = useState<boolean>(false);
  const [previewOpen, setPreviewOpen] = useState<boolean>(false);
  const [previewPdf, setPreviewPdf] = useState<GeneratedCustomReportPdf | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const authorized = canExportCustomReport(currentAdminRole);

  const loadLiveDatasets = useCallback(async () => {
    if (!authorized) {
      setIsLoadingData(false);
      setLoadError('Access denied: Your role does not have permission to generate reports.');
      return;
    }

    setIsLoadingData(true);
    setLoadError(null);
    try {
      const [fetched, logo] = await Promise.all([
        fetchCustomReportDataset({
          selectedSections: ALL_REPORT_SECTION_IDS,
          eventYear: selectedYear,
          adminRole: currentAdminRole,
          generatedBy: adminName,
          fallbackRegistrations: registrations,
          fallbackDonations: donations,
          fallbackGuardians: guardians,
          fallbackDressDistributions: dressDistributions,
        }),
        logoAsset ? Promise.resolve(logoAsset) : loadSchoolLogoDataUrl(),
      ]);
      setDataset(fetched);
      if (logo && !logoAsset) {
        setLogoAsset(logo);
      }
    } catch (err: any) {
      setLoadError(err?.message || 'Failed to load live report statistics from Supabase.');
    } finally {
      setIsLoadingData(false);
    }
  }, [
    authorized,
    selectedYear,
    currentAdminRole,
    adminName,
    registrations,
    donations,
    guardians,
    dressDistributions,
    logoAsset,
  ]);

  useEffect(() => {
    void loadLiveDatasets();
    // Load on mount / year / role change; manual refresh re-syncs latest DB state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedYear, currentAdminRole, authorized]);

  const orderedSelected = useMemo(
    () => getOrderedSelectedSections(selectedIds),
    [selectedIds]
  );
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const reportMode = useMemo(() => getReportMode(selectedIds), [selectedIds]);
  const dynamicTitle = useMemo(
    () => buildCustomReportTitle(selectedIds, selectedYear),
    [selectedIds, selectedYear]
  );

  const toggleSection = (id: ReportSectionId) => {
    setNotice(null);
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleSelectAll = () => {
    setNotice(null);
    setSelectedIds([...ALL_REPORT_SECTION_IDS]);
  };

  const handleDeselectAll = () => {
    setNotice(null);
    setSelectedIds([]);
  };

  const handleApplyPreset = (sections: ReportSectionId[]) => {
    setNotice(null);
    setSelectedIds([...sections]);
  };

  const ensureFreshDatasetForAction = async (): Promise<CustomReportDataset> => {
    if (dataset) return dataset;
    const fetched = await fetchCustomReportDataset({
      selectedSections: selectedIds,
      eventYear: selectedYear,
      adminRole: currentAdminRole,
      generatedBy: adminName,
      fallbackRegistrations: registrations,
      fallbackDonations: donations,
      fallbackGuardians: guardians,
      fallbackDressDistributions: dressDistributions,
    });
    setDataset(fetched);
    return fetched;
  };

  const handlePreview = async () => {
    if (selectedIds.length === 0) return;
    setNotice(null);
    setIsGeneratingPdf(true);
    try {
      const [activeData, logo] = await Promise.all([
        ensureFreshDatasetForAction(),
        logoAsset ? Promise.resolve(logoAsset) : loadSchoolLogoDataUrl(),
      ]);
      if (logo && !logoAsset) setLogoAsset(logo);

      const generated = generateCustomReportPdf(activeData, {
        selectedSections: selectedIds,
        logo,
        triggerDownload: false,
      });
      setPreviewPdf(generated);
      setPreviewOpen(true);
    } catch (err: any) {
      setNotice({
        type: 'error',
        message: err?.message || 'Could not build report preview.',
      });
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (selectedIds.length === 0) return;
    setNotice(null);
    setIsGeneratingPdf(true);
    try {
      const [activeData, logo] = await Promise.all([
        ensureFreshDatasetForAction(),
        logoAsset ? Promise.resolve(logoAsset) : loadSchoolLogoDataUrl(),
      ]);
      if (logo && !logoAsset) setLogoAsset(logo);

      const generated = generateCustomReportPdf(activeData, {
        selectedSections: selectedIds,
        logo,
        triggerDownload: true,
      });
      setPreviewPdf(generated);
      setNotice({
        type: 'success',
        message: `Downloaded "${generated.filename}" (${generated.selectedSections.length} section${
          generated.selectedSections.length === 1 ? '' : 's'
        }, ${generated.pageCount} page${generated.pageCount === 1 ? '' : 's'}, ${(
          generated.blob.size / 1024
        ).toFixed(0)} KB).`,
      });
    } catch (err: any) {
      setNotice({
        type: 'error',
        message: err?.message || 'Failed to generate PDF report.',
      });
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  const renderCardPreview = (sectionId: ReportSectionId) => {
    if (isLoadingData && !dataset) {
      return (
        <div className="mt-3 pt-3 border-t border-slate-100 space-y-2 animate-pulse">
          <div className="flex justify-between gap-2">
            <div className="h-3 w-20 bg-slate-200 rounded" />
            <div className="h-3 w-12 bg-slate-200 rounded" />
          </div>
          <div className="h-2 w-full bg-slate-100 rounded-full" />
        </div>
      );
    }
    if (!dataset) {
      return (
        <div className="mt-3 pt-3 border-t border-slate-100 text-[11px] text-slate-400">
          Preview unavailable
        </div>
      );
    }

    switch (sectionId) {
      case 'registration_overview': {
        const d = dataset.registrationOverview;
        if (!d) return null;
        const total = Math.max(1, d.totalAttendees);
        return (
          <div className="mt-3 pt-3 border-t border-slate-200/70 space-y-2">
            <div className="grid grid-cols-3 gap-2 text-[11px]">
              <div>
                <div className="text-slate-500">Total</div>
                <div className="font-black text-slate-900 tabular-nums">{fmtInt(d.totalAttendees)}</div>
              </div>
              <div>
                <div className="text-slate-500">Alumni</div>
                <div className="font-bold text-sky-700 tabular-nums">{fmtInt(d.formerStudents)}</div>
              </div>
              <div>
                <div className="text-slate-500">Current / Guard.</div>
                <div className="font-bold text-indigo-700 tabular-nums">
                  {fmtInt(d.currentStudents)} / {fmtInt(d.confirmedGuardians)}
                </div>
              </div>
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden flex">
              <div className="bg-sky-500 h-full" style={{ width: `${(d.formerStudents / total) * 100}%` }} />
              <div className="bg-indigo-500 h-full" style={{ width: `${(d.currentStudents / total) * 100}%` }} />
              <div className="bg-emerald-500 h-full" style={{ width: `${(d.confirmedGuardians / total) * 100}%` }} />
            </div>
          </div>
        );
      }

      case 'batch_year_registration': {
        const d = dataset.batchYearRegistration;
        if (!d) return null;
        const top = d.rows.slice(0, 3);
        const maxC = Math.max(...top.map((r) => r.totalCount), 1);
        return (
          <div className="mt-3 pt-3 border-t border-slate-200/70 space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-500">{fmtInt(d.totalGroups)} batches/classes</span>
              <span className="font-bold text-indigo-700">
                {fmtInt(d.alumniGroups)} alumni • {fmtInt(d.currentGroups)} current
              </span>
            </div>
            <div className="flex items-end gap-1.5 h-6">
              {top.length > 0 ? (
                top.map((r) => (
                  <div key={r.groupKey} className="flex-1 flex flex-col justify-end h-full">
                    <div
                      className="rounded-t bg-indigo-500/80 w-full"
                      style={{ height: `${Math.max(18, (r.totalCount / maxC) * 100)}%` }}
                      title={`${r.groupKey}: ${r.totalCount}`}
                    />
                    <span className="text-[9px] text-slate-500 truncate mt-0.5 text-center">
                      {r.groupKey}
                    </span>
                  </div>
                ))
              ) : (
                <span className="text-[11px] text-slate-400">No batch data</span>
              )}
            </div>
          </div>
        );
      }

      case 'id_card_statistics': {
        const d = dataset.idCardStatistics;
        if (!d) return null;
        const denom = Math.max(1, d.studentRequired);
        return (
          <div className="mt-3 pt-3 border-t border-slate-200/70 space-y-2">
            <div className="grid grid-cols-3 gap-2 text-[11px]">
              <div>
                <div className="text-slate-500">Required</div>
                <div className="font-black text-slate-900 tabular-nums">{fmtInt(d.totalRequired)}</div>
              </div>
              <div>
                <div className="text-slate-500">Generated</div>
                <div className="font-bold text-emerald-700 tabular-nums">{fmtInt(d.generated)}</div>
              </div>
              <div>
                <div className="text-slate-500">Pending</div>
                <div className="font-bold text-amber-700 tabular-nums">{fmtInt(d.pending)}</div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <div className="h-1.5 flex-1 rounded-full bg-slate-100 overflow-hidden">
                <div className="bg-teal-600 h-full" style={{ width: `${(d.generated / denom) * 100}%` }} />
              </div>
              <span className="text-[10px] font-semibold text-slate-500 whitespace-nowrap">
                Print: N/A
              </span>
            </div>
          </div>
        );
      }

      case 'tshirt_distribution': {
        const d = dataset.tshirtDistribution;
        if (!d) return null;
        const denom = Math.max(1, d.totalQuantity);
        return (
          <div className="mt-3 pt-3 border-t border-slate-200/70 space-y-2">
            <div className="grid grid-cols-3 gap-2 text-[11px]">
              <div>
                <div className="text-slate-500">Total Qty</div>
                <div className="font-black text-slate-900 tabular-nums">{fmtInt(d.totalQuantity)}</div>
              </div>
              <div>
                <div className="text-slate-500">Collected</div>
                <div className="font-bold text-emerald-700 tabular-nums">{fmtInt(d.totalCollected)}</div>
              </div>
              <div>
                <div className="text-slate-500">Remaining</div>
                <div className="font-bold text-purple-700 tabular-nums">{fmtInt(d.totalRemaining)}</div>
              </div>
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
              <div className="bg-purple-600 h-full" style={{ width: `${(d.totalCollected / denom) * 100}%` }} />
            </div>
          </div>
        );
      }

      case 'finance_revenue_overview': {
        const d = dataset.financeRevenueOverview;
        if (!d) return null;
        return (
          <div className="mt-3 pt-3 border-t border-slate-200/70 grid grid-cols-3 gap-2 text-[11px]">
            <div>
              <div className="text-slate-500">Collected</div>
              <div className="font-black text-emerald-700 tabular-nums truncate">
                {formatBdtAmount(d.totalConfirmedCollection)}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Expenses</div>
              <div className="font-bold text-amber-700 tabular-nums truncate">
                {formatBdtAmount(d.totalApprovedExpenses)}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Balance</div>
              <div className="font-black text-slate-900 tabular-nums truncate">
                {formatBdtAmount(d.availableBalance)}
              </div>
            </div>
          </div>
        );
      }

      case 'donation_report': {
        const d = dataset.donationReport;
        if (!d) return null;
        return (
          <div className="mt-3 pt-3 border-t border-slate-200/70 grid grid-cols-3 gap-2 text-[11px]">
            <div>
              <div className="text-slate-500">Confirmed</div>
              <div className="font-black text-rose-700 tabular-nums truncate">
                {formatBdtAmount(d.confirmedAmount)}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Paid Donors</div>
              <div className="font-bold text-slate-900 tabular-nums">{fmtInt(d.confirmedCount)}</div>
            </div>
            <div>
              <div className="text-slate-500">Purposes</div>
              <div className="font-bold text-slate-700 tabular-nums">{fmtInt(d.byPurpose.length)}</div>
            </div>
          </div>
        );
      }

      case 'expense_report': {
        const d = dataset.expenseReport;
        if (!d) return null;
        return (
          <div className="mt-3 pt-3 border-t border-slate-200/70 grid grid-cols-3 gap-2 text-[11px]">
            <div>
              <div className="text-slate-500">Approved</div>
              <div className="font-black text-amber-700 tabular-nums truncate">
                {d.source === 'UNAVAILABLE' ? 'N/A' : formatBdtAmount(d.approvedAmount)}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Categories</div>
              <div className="font-bold text-slate-900 tabular-nums">{fmtInt(d.categoryBreakdown.length)}</div>
            </div>
            <div>
              <div className="text-slate-500">No Receipt</div>
              <div className="font-bold text-rose-700 tabular-nums">{fmtInt(d.missingReceiptCount)}</div>
            </div>
          </div>
        );
      }

      case 'payment_status_report': {
        const d = dataset.paymentStatusReport;
        if (!d) return null;
        const paid = d.statusBreakdown.find((s) => s.label === 'Paid')?.count || 0;
        const pending = d.statusBreakdown.find((s) => s.label === 'Pending')?.count || 0;
        const denom = Math.max(1, d.totalRegistrations);
        return (
          <div className="mt-3 pt-3 border-t border-slate-200/70 space-y-2">
            <div className="grid grid-cols-3 gap-2 text-[11px]">
              <div>
                <div className="text-slate-500">Paid</div>
                <div className="font-black text-emerald-700 tabular-nums">{fmtInt(paid)}</div>
              </div>
              <div>
                <div className="text-slate-500">Pending</div>
                <div className="font-bold text-amber-700 tabular-nums">{fmtInt(pending)}</div>
              </div>
              <div>
                <div className="text-slate-500">w/ Donation</div>
                <div className="font-bold text-rose-700 tabular-nums">{fmtInt(d.paidWithDonationCount)}</div>
              </div>
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden flex">
              <div className="bg-emerald-500 h-full" style={{ width: `${(paid / denom) * 100}%` }} />
              <div className="bg-amber-500 h-full" style={{ width: `${(pending / denom) * 100}%` }} />
            </div>
          </div>
        );
      }
    }
  };

  if (!authorized) {
    return (
      <div className="bg-white rounded-2xl p-8 border border-rose-200 text-center space-y-2">
        <AlertCircle className="w-8 h-8 text-rose-600 mx-auto" />
        <h3 className="text-base font-bold text-slate-900">Access Restricted</h3>
        <p className="text-xs text-slate-600">
          Your account role does not have permission to access Export &amp; Reports.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-6xl">
      {/* Main Custom PDF Report Builder Card */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        {/* Header */}
        <div className="px-6 py-5 border-b border-slate-100 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-[10px] font-extrabold uppercase tracking-wider text-emerald-700">
                <Sparkles className="w-3 h-3" />
                Custom PDF Report Builder
              </span>
              <span className="text-xs text-slate-400 font-mono">PLSCF-{selectedYear}</span>
            </div>
            <h2 className="text-lg sm:text-xl font-black text-slate-900">
              Export &amp; Custom Reports
            </h2>
            <p className="text-xs text-slate-500">
              Select one section for a dedicated PDF, multiple sections for a combined report, or all sections for a Complete Executive PDF.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void loadLiveDatasets()}
            disabled={isLoadingData}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-700 transition-colors cursor-pointer self-start md:self-center disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoadingData ? 'animate-spin' : ''}`} />
            <span>{isLoadingData ? 'Syncing live data...' : 'Refresh Live Data'}</span>
          </button>
        </div>

        {/* Sticky Selection Controls Toolbar */}
        <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleSelectAll}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-300 hover:border-emerald-500 hover:text-emerald-700 text-xs font-bold text-slate-700 transition-colors cursor-pointer"
            >
              <CheckSquare className="w-3.5 h-3.5" />
              <span>Select All</span>
            </button>
            <button
              type="button"
              onClick={handleDeselectAll}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-300 hover:border-slate-500 text-xs font-bold text-slate-700 transition-colors cursor-pointer"
            >
              <Square className="w-3.5 h-3.5" />
              <span>Deselect All</span>
            </button>

            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-bold">
              <span className="tabular-nums">
                {orderedSelected.length} / {REPORT_SECTIONS.length} selected
              </span>
              {orderedSelected.length > 0 && (
                <>
                  <span className="text-slate-500">•</span>
                  <span className="text-emerald-300">
                    {reportMode === 'complete'
                      ? 'Complete Report'
                      : reportMode === 'single'
                      ? 'Single Section'
                      : 'Combined PDF'}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handlePreview()}
              disabled={orderedSelected.length === 0 || isGeneratingPdf}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border-2 border-slate-900 bg-white hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-extrabold text-slate-900 transition-all cursor-pointer"
            >
              {isGeneratingPdf ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Eye className="w-3.5 h-3.5" />
              )}
              <span>Preview Report</span>
            </button>

            <button
              type="button"
              onClick={() => void handleDownloadPdf()}
              disabled={orderedSelected.length === 0 || isGeneratingPdf}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-extrabold text-white shadow-sm shadow-emerald-600/20 transition-all cursor-pointer"
            >
              {isGeneratingPdf ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>Download PDF</span>
            </button>
          </div>
        </div>

        {/* Quick Scenario Presets + Generated Title Bar */}
        <div className="px-6 py-3 bg-white border-b border-slate-100 flex flex-col md:flex-row md:items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-bold text-slate-400 mr-1">Quick Select:</span>
            {QUICK_PRESETS.map((preset) => {
              const isMatch =
                preset.sections.length === orderedSelected.length &&
                preset.sections.every((id) => selectedSet.has(id));
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => handleApplyPreset(preset.sections)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors cursor-pointer ${
                    isMatch
                      ? 'bg-emerald-50 border-emerald-500 text-emerald-800'
                      : 'bg-slate-50 border-slate-200 text-slate-600 hover:border-slate-400 hover:text-slate-900'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
          {orderedSelected.length > 0 && (
            <div className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 min-w-0">
              <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className="truncate font-medium text-slate-700">{dynamicTitle}</span>
            </div>
          )}
        </div>

        {/* Alerts & Notices */}
        <div className="px-6 pt-4 space-y-2 empty:hidden">
          {loadError && (
            <div className="flex items-start gap-2 rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-xs text-rose-800">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{loadError}</span>
            </div>
          )}
          {dataset && dataset.warnings.length > 0 && (
            <div className="flex items-start gap-2 rounded-xl bg-amber-50 border border-amber-200 px-4 py-2.5 text-xs text-amber-900">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
              <div className="space-y-0.5">
                {dataset.warnings.map((w, i) => (
                  <p key={i}>{w}</p>
                ))}
              </div>
            </div>
          )}
          {notice && (
            <div
              className={`flex items-start gap-2 rounded-xl px-4 py-3 text-xs border ${
                notice.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}
            >
              {notice.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              )}
              <span className="font-medium">{notice.message}</span>
            </div>
          )}
        </div>

        {/* 8 Selectable Section Cards */}
        <div className="p-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {REPORT_SECTIONS.map((meta) => {
              const Icon = SECTION_ICONS[meta.id];
              const isSelected = selectedSet.has(meta.id);
              return (
                <button
                  key={meta.id}
                  type="button"
                  role="checkbox"
                  aria-checked={isSelected}
                  onClick={() => toggleSection(meta.id)}
                  className={`group text-left rounded-2xl p-4 sm:p-5 border-2 transition-all cursor-pointer flex flex-col justify-between ${
                    isSelected
                      ? 'border-emerald-600 bg-emerald-50/40 shadow-sm ring-1 ring-emerald-600/20'
                      : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/60'
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <div
                          className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 transition-transform group-hover:scale-105"
                          style={{
                            backgroundColor: `${meta.accentHex}15`,
                            color: meta.accentHex,
                          }}
                        >
                          <Icon className="w-5 h-5" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                            Module {meta.order}
                          </div>
                          <h3 className="text-sm font-black text-slate-900 leading-snug">
                            {meta.title}
                          </h3>
                        </div>
                      </div>

                      {/* Checkbox Indicator */}
                      <span
                        className={`w-6 h-6 rounded-lg border-2 flex items-center justify-center shrink-0 transition-colors ${
                          isSelected
                            ? 'bg-emerald-600 border-emerald-600 text-white'
                            : 'bg-white border-slate-300 group-hover:border-slate-400'
                        }`}
                      >
                        {isSelected && <Check className="w-4 h-4 stroke-[3]" />}
                      </span>
                    </div>

                    <p className="text-xs text-slate-600 mt-2.5 leading-relaxed">
                      {meta.description}
                    </p>
                  </div>

                  {renderCardPreview(meta.id)}
                </button>
              );
            })}
          </div>

          {orderedSelected.length === 0 && (
            <div className="mt-4 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-3 text-center text-xs text-slate-500">
              No report sections selected. Choose at least one module above to preview or download a PDF.
            </div>
          )}

          {dataset && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
              <span>Last synced from Supabase: {dataset.generatedAtDhaka} (Asia/Dhaka)</span>
              <span>Only selected sections are rendered inside the generated PDF.</span>
            </div>
          )}
        </div>
      </div>

      {/* Preserved Existing CSV Exports Section */}
      <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-xs space-y-4">
        <div>
          <h3 className="text-base font-bold text-slate-900">Raw CSV Data Exports</h3>
          <p className="text-xs text-slate-500">
            Download comprehensive administrative datasets for event audit and spreadsheet reporting.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <button
            type="button"
            onClick={onExportRegistrationsCsv}
            className="p-5 rounded-2xl border-2 border-slate-200 hover:border-emerald-600 text-left transition-all cursor-pointer space-y-2 group"
          >
            <Download className="w-6 h-6 text-emerald-600 group-hover:scale-110 transition-transform" />
            <h4 className="font-bold text-slate-900 text-sm">Export Registrations CSV</h4>
            <p className="text-xs text-slate-500">
              All attendee personal details, batches, T-shirt sizes, and payment records.
            </p>
          </button>

          <button
            type="button"
            onClick={onExportDonationsCsv}
            className="p-5 rounded-2xl border-2 border-slate-200 hover:border-emerald-600 text-left transition-all cursor-pointer space-y-2 group"
          >
            <Download className="w-6 h-6 text-emerald-600 group-hover:scale-110 transition-transform" />
            <h4 className="font-bold text-slate-900 text-sm">Export Donations CSV</h4>
            <p className="text-xs text-slate-500">
              Complete patron contribution ledger with transaction references.
            </p>
          </button>
        </div>
      </div>

      {/* Preview Before Download Modal */}
      {dataset && (
        <CustomReportPreviewModal
          isOpen={previewOpen}
          dataset={dataset}
          selectedSections={selectedIds}
          previewPdf={previewPdf}
          isGeneratingPdf={isGeneratingPdf}
          onBack={() => setPreviewOpen(false)}
          onDownload={() => void handleDownloadPdf()}
        />
      )}
    </div>
  );
};
