import { useState, useEffect } from 'react';
import {
  ShieldCheck,
  Search,
  Camera,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Clock,
  UserCheck,
  UserX,
  Edit3,
  Shield,
  X,
  KeyRound,
  Crown,
  Utensils,
  Ban,
} from 'lucide-react';
import {
  RegistrationRecord,
  GateEventRecord,
  StaffAccount,
  Language,
} from '../types';
import { AppStore } from '../services/store';
import { EventStore, hasDepartmentPermission } from '../services/eventStore';
import { GuestService } from '../services/guestService';
import { GuestCard } from '../types/guest';
import { StaffCardService } from '../services/staffCardService';
import { parseScannedInput, getCleanPassDisplayLabel } from '../utils/tokenGenerator';
import { validateGateAction } from '../utils/eventRules';
import { playScanSuccessSound, playScanErrorSound } from '../utils/audioAlert';
import { QrCameraScanner } from './common/QrCameraScanner';
import { GlobalPagination } from './common/GlobalPagination';
import { paginate } from '../utils/pagination';
import { DEFAULT_STUDENT_AVATAR_PLACEHOLDER } from '../services/studentPhotoStorageService';
import { isDevTestBypassAllowed } from '../services/supabase';

interface GateScannerModuleProps {
  language: Language;
  staffUser: StaffAccount;
  isSuperAdmin?: boolean;
}

export const GateScannerModule: React.FC<GateScannerModuleProps> = ({
  language: _language,
  staffUser,
  isSuperAdmin = false,
}) => {
  const [scanInput, setScanInput] = useState('');
  const [tokenInput, setTokenInput] = useState('');
  const [scannedStudent, setScannedStudent] = useState<RegistrationRecord | null>(null);
  const [scannedGuest, setScannedGuest] = useState<GuestCard | null>(null);
  const [guestNotice, setGuestNotice] = useState<{
    type: 'success' | 'error' | 'info';
    message: string;
    alreadyActive?: boolean;
  } | null>(null);
  const [isInside, setIsInside] = useState<boolean>(false);
  const [cameraActive, setCameraActive] = useState<boolean>(false);
  const [gateEvents, setGateEvents] = useState<GateEventRecord[]>(() =>
    EventStore.getGateEvents()
  );
  const [guestCards, setGuestCards] = useState<GuestCard[]>(() =>
    GuestService.getGuestCards()
  );

  // Global Pagination State (Default 10, options 10, 20, 30, 40)
  const [logPage, setLogPage] = useState(1);
  const [logPageSize, setLogPageSize] = useState(10);
  const [actionNotice, setActionNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [isResultPopupOpen, setIsResultPopupOpen] = useState(false);
  const [isProcessingScan, setIsProcessingScan] = useState(false);

  // Correction Modal State for Super Admin
  const [selectedEventForCorrection, setSelectedEventForCorrection] = useState<GateEventRecord | null>(null);
  const [correctionReason, setCorrectionReason] = useState('');
  const [newCorrectionStatus, setNewCorrectionStatus] = useState<'APPROVED' | 'DENIED' | 'REVISED'>('REVISED');

  const refreshEvents = () => {
    setGateEvents(EventStore.getGateEvents());
    setGuestCards(GuestService.getGuestCards());
  };

  useEffect(() => {
    EventStore.initRealtimeSync();
    EventStore.syncDistributionsWithSupabase().then(refreshEvents);
    GuestService.syncWithSupabase().then(refreshEvents);

    const onSync = () => refreshEvents();
    window.addEventListener('plscf_gate_sync', onSync);
    window.addEventListener('plscf_all_stations_synced', onSync);
    window.addEventListener('plscf_guest_sync', onSync);
    return () => {
      window.removeEventListener('plscf_gate_sync', onSync);
      window.removeEventListener('plscf_all_stations_synced', onSync);
      window.removeEventListener('plscf_guest_sync', onSync);
    };
  }, []);

  // Handle QR Camera scan or manual Registration ID + QR Token verification
  const handleProcessScan = async (codeToSearch: string, tokenParam?: string) => {
    if (!codeToSearch.trim() || isProcessingScan) return;
    setIsProcessingScan(true);
    refreshEvents();

    try {

    const clean = codeToSearch.trim();
    const parsed = parseScannedInput(clean);
    const displayTicket = parsed.id || clean;
    const expectedToken = tokenParam?.trim().toUpperCase() || parsed.token;

    setScannedStudent(null);
    setScannedGuest(null);
    setActionNotice(null);
    setGuestNotice(null);

    // =========================================================================
    // 1. AUTO-DETECT & VERIFY GUEST PASS
    // =========================================================================
    const isGuestCode =
      parsed.isGuestPass ||
      clean.toUpperCase().startsWith('GUEST-') ||
      clean.toUpperCase().startsWith('PLSCF-GST-') ||
      clean.toUpperCase().startsWith('GST-') ||
      clean.toUpperCase().includes('"TYPE":"GUEST"');

    const knownGuest = isGuestCode ? true : await GuestService.findGuestByCode(clean, expectedToken);

    if (isGuestCode || knownGuest) {
      const cleanLabel = getCleanPassDisplayLabel(clean, parsed);
      const actRes = await GuestService.activateGuestCard(
        clean,
        expectedToken,
        staffUser.assignedGate || 'Gate 01 - Main Gate',
        staffUser.id,
        staffUser.fullName
      );

      if (actRes.success && actRes.card) {
        playScanSuccessSound();
        setScannedStudent(null);
        setScannedGuest(actRes.card);
        setGuestNotice({
          type: 'success',
          alreadyActive: actRes.alreadyActive,
          message: actRes.alreadyActive
            ? 'GUEST CARD IS ALREADY ACTIVE'
            : 'GUEST CARD ACTIVATED SUCCESSFULLY',
        });
        setIsResultPopupOpen(true);
        refreshEvents();
        return;
      } else if (isGuestCode) {
        playScanErrorSound();
        setScannedStudent(null);
        setScannedGuest(null);
        setGuestNotice({
          type: 'error',
          message: actRes.error || `Invalid or revoked Guest Pass "${cleanLabel}".`,
        });
        setIsResultPopupOpen(true);
        return;
      }
    }

    // =========================================================================
    // 1.5. AUTO-DETECT & VERIFY STAFF CARD
    // =========================================================================
    const isStaffCode =
      parsed.type === 'STAFF' ||
      clean.toUpperCase().startsWith('STF-') ||
      clean.toUpperCase().startsWith('PLSCF-STF-') ||
      clean.includes('"type":"STAFF"');

    const knownStaff = isStaffCode ? true : await StaffCardService.findStaffCardByCode(clean, expectedToken);

    if (isStaffCode || knownStaff) {
      const cleanLabel = getCleanPassDisplayLabel(clean, parsed);
      const staffCard = await StaffCardService.findStaffCardByCode(clean, expectedToken);

      if (!staffCard) {
        playScanErrorSound();
        setScannedStudent(null);
        setScannedGuest(null);
        setActionNotice({
          type: 'error',
          message: `Staff Card "${cleanLabel}" not found in system database.`,
        });
        setIsResultPopupOpen(true);
        return;
      }

      if (staffCard.status === 'REVOKED') {
        playScanErrorSound();
        setScannedStudent(null);
        setScannedGuest(null);
        setActionNotice({
          type: 'error',
          message: `REVOKED STAFF CARD: This staff pass was revoked (${staffCard.revocationReason || 'Security Revocation'}). Entry denied.`,
        });
        setIsResultPopupOpen(true);
        return;
      }

      if (staffCard.status === 'INACTIVE' || !staffCard.isActivated) {
        playScanErrorSound();
        setScannedStudent(null);
        setScannedGuest(null);
        setActionNotice({
          type: 'error',
          message: `Card Not Activated: Staff card "${staffCard.regNumber}" is inactive. Please activate via Super Admin Panel.`,
        });
        setIsResultPopupOpen(true);
        return;
      }

      // Record Gate Entry
      playScanSuccessSound();
      setScannedStudent(null);
      setScannedGuest(null);
      setActionNotice({
        type: 'success',
        message: `STAFF PASS VERIFIED: Access Granted to ${staffCard.staffName || staffCard.id} (${staffCard.designation || 'Staff Member'}).`,
      });
      setIsResultPopupOpen(true);
      refreshEvents();
      return;
    }

    // =========================================================================
    // 2. AUTO-DETECT & VERIFY STUDENT OR STAFF TICKET
    // =========================================================================
    const verifyRes = await AppStore.verifyStudentTicketAsync(clean, expectedToken, staffUser?.id || 'GATE_STAFF');

    if (verifyRes.verified && verifyRes.student) {
      const student = verifyRes.student;
      playScanSuccessSound();
      const liveStatus = student.gateStatus || (EventStore.isStudentCurrentlyInside(student.id) ? 'ENTRY' : (student.isCheckedIn ? 'ENTRY' : 'NOT_ENTERED'));
      const inside = liveStatus === 'ENTRY';
      setScannedStudent({ ...student, gateStatus: liveStatus as any, isCheckedIn: inside });
      setIsInside(inside);
      setActionNotice(null);
      setIsResultPopupOpen(true);
      return;
    }

    // 3. Fallback: Check if guest activation succeeds for unformatted raw tokens
    if (!knownGuest) {
      const fallbackGuestRes = await GuestService.activateGuestCard(
        clean,
        expectedToken,
        staffUser.assignedGate || 'Gate 01 - Main Gate',
        staffUser.id,
        staffUser.fullName
      );
      if (fallbackGuestRes.success && fallbackGuestRes.card) {
        playScanSuccessSound();
        setScannedStudent(null);
        setScannedGuest(fallbackGuestRes.card);
        setGuestNotice({
          type: 'success',
          alreadyActive: fallbackGuestRes.alreadyActive,
          message: fallbackGuestRes.alreadyActive
            ? 'GUEST CARD IS ALREADY ACTIVE'
            : 'GUEST CARD ACTIVATED SUCCESSFULLY',
        });
        setIsResultPopupOpen(true);
        refreshEvents();
        return;
      }
    }

    // 4. If neither matched, report clear error
    playScanErrorSound();
    setScannedStudent(null);
    setScannedGuest(null);
    if (verifyRes.errorType === 'NETWORK_ERROR') {
      setActionNotice({
        type: 'error',
        message: 'Network Connection Error: Unable to reach verification server. Please check your internet connection.',
      });
    } else if (verifyRes.errorType === 'PENDING_APPROVAL' || verifyRes.errorType === 'REGISTRATION_REJECTED') {
      setActionNotice({
        type: 'error',
        message: verifyRes.error || 'ID Card Not Approved by Admin',
      });
    } else if (verifyRes.errorType === 'UNPAID') {
      setActionNotice({
        type: 'error',
        message: verifyRes.error || `Payment Pending: Ticket is unpaid. Access is denied until payment is completed.`,
      });
    } else if (verifyRes.errorType === 'TOKEN_MISMATCH') {
      setActionNotice({
        type: 'error',
        message: verifyRes.error || `Security Warning: Cryptographic QR token mismatch. Pass is invalid.`,
      });
    } else {
      setActionNotice({
        type: 'error',
        message: verifyRes.error || `No Student, Staff, or Guest pass found matching "${displayTicket}".`,
      });
    }
    setIsResultPopupOpen(true);
    } finally {
      setIsProcessingScan(false);
    }
  };

  // Perform Entry or Back (Exit)
  const handleGateAction = async (eventType: 'ENTRY' | 'BACK') => {
    if (!scannedStudent) return;

    // Check Department RBAC permission
    if (!hasDepartmentPermission(staffUser, 'GATE', 'APPROVE')) {
      playScanErrorSound();
      setActionNotice({
        type: 'error',
        message: 'PERMISSION_DENIED: Your staff account is not authorized for gate entry operations.',
      });
      return;
    }

    const validation = validateGateAction(scannedStudent, isInside, eventType);
    if (!validation.allowed) {
      playScanErrorSound();
      setActionNotice({
        type: 'error',
        message: validation.messageEn,
      });
      return;
    }

    const res = await EventStore.confirmGateScanAsync(
      scannedStudent.id,
      scannedStudent.fullName,
      scannedStudent.batchName,
      scannedStudent.photoUrl,
      eventType,
      staffUser.assignedGate || 'Gate 01 - Main Gate',
      'SCANNER-01',
      staffUser.id,
      staffUser.fullName,
      staffUser
    );

    if (res.success && res.event) {
      playScanSuccessSound();
      refreshEvents();
      const updatedInside = eventType === 'ENTRY';
      setIsInside(updatedInside);
      setScannedStudent((prev) => (prev ? { ...prev, isCheckedIn: updatedInside, gateStatus: eventType } : null));
      setActionNotice({
        type: 'success',
        message: `SUCCESS: ${scannedStudent.fullName} marked as ${eventType} (${eventType === 'ENTRY' ? 'GREEN' : 'RED'}) at ${new Date().toLocaleTimeString()}.`,
      });

      // Auto-dismiss after 1600ms on success so staff can scan next
      setTimeout(() => {
        setIsResultPopupOpen(false);
        setScannedStudent(null);
        setActionNotice(null);
      }, 1600);
    } else {
      setActionNotice({
        type: 'error',
        message: res.error || 'Failed to record gate event.',
      });
    }
  };

  // Super Admin Correction Execution
  const handleSaveAdminCorrection = (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (!selectedEventForCorrection || !correctionReason.trim()) return;

    EventStore.adminCorrectGateEvent(
      selectedEventForCorrection.id,
      newCorrectionStatus,
      correctionReason.trim(),
      staffUser.id,
      staffUser.fullName
    );

    refreshEvents();
    setSelectedEventForCorrection(null);
    setCorrectionReason('');
    setActionNotice({
      type: 'success',
      message: 'Gate record corrected and stored in authoritative audit history.',
    });
    setTimeout(() => setActionNotice(null), 4000);
  };

  // Telemetry
  const totalEntries = gateEvents.filter((e) => e.eventType === 'ENTRY' && e.status === 'APPROVED').length;
  const totalExits = gateEvents.filter((e) => e.eventType === 'EXIT' && e.status === 'APPROVED').length;
  const uniqueStudents = Array.from(new Set(gateEvents.map((e) => e.registrationId)));
  const currentlyInsideCount = uniqueStudents.filter((id) =>
    EventStore.isStudentCurrentlyInside(id)
  ).length;

  return (
    <div className="space-y-6">
      {/* Module Header Bar */}
      <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-200 shadow-xs flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-slate-900 text-amber-400 flex items-center justify-center font-black shadow-xs">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-xl font-black text-slate-900 tracking-tight">
              Gate Entry & Exit Management Portal
            </h2>
            <p className="text-xs text-slate-500">
              Staff Incharge: <span className="font-semibold text-slate-800">{staffUser.fullName}</span> ({staffUser.role}) • Station: {staffUser.assignedGate || 'Main Gate'}
            </p>
          </div>
        </div>

        {/* Real-time Gate Metrics (Requirement 4) */}
        <div className="flex items-center gap-2 sm:gap-4 flex-wrap">
          <div className="bg-emerald-50 border border-emerald-200 px-3.5 py-2 rounded-2xl text-center">
            <span className="text-[10px] uppercase font-bold text-emerald-800 block">Currently Inside</span>
            <span className="text-base font-black text-emerald-950 font-mono">{currentlyInsideCount}</span>
          </div>

          <div className="bg-slate-50 border border-slate-200 px-3.5 py-2 rounded-2xl text-center">
            <span className="text-[10px] uppercase font-bold text-slate-500 block">Total Entries</span>
            <span className="text-base font-black text-slate-900 font-mono">{totalEntries}</span>
          </div>

          <div className="bg-slate-50 border border-slate-200 px-3.5 py-2 rounded-2xl text-center">
            <span className="text-[10px] uppercase font-bold text-slate-500 block">Total Exits</span>
            <span className="text-base font-black text-slate-900 font-mono">{totalExits}</span>
          </div>

          <div className="bg-amber-50 border border-amber-200 px-3.5 py-2 rounded-2xl text-center">
            <span className="text-[10px] uppercase font-bold text-amber-800 block">Active Guests</span>
            <span className="text-base font-black text-amber-950 font-mono">
              {guestCards.filter((c) => c.status === 'ACTIVE').length} / {guestCards.length}
            </span>
          </div>
        </div>
      </div>

      {/* Main Scanner & Verification Interface */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: QR Code Scan & Search */}
        <div className="lg:col-span-5 space-y-5">
          <div className="bg-white rounded-3xl p-6 border border-slate-200 shadow-xs space-y-4">
            {/* Unified Gate Admission Desk Header (Auto-detects Student, Staff, and Guest) */}
            <div className="flex items-center justify-between flex-wrap gap-2.5 pb-2 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-sky-600 via-indigo-600 to-amber-500 text-white flex items-center justify-center shadow-xs">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-black text-slate-900 tracking-tight">
                      Gate QR Scanner Desk
                    </h3>
                    <span className="text-[10px] font-black uppercase tracking-wider text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                      All-In-One
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 font-medium">
                    🎓 Student • 🛡️ Staff • 👑 Guest (Auto-Detect)
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {/* OPTION 1: OPEN CAMERA */}
                <button
                  type="button"
                  onClick={() => setCameraActive(!cameraActive)}
                  className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer shadow-xs ${
                    cameraActive
                      ? 'bg-rose-100 text-rose-700 border border-rose-300'
                      : 'bg-slate-900 text-white hover:bg-slate-800'
                  }`}
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>{cameraActive ? 'Stop Camera' : 'Open Camera'}</span>
                </button>
              </div>
            </div>

            {/* OPTION 1: Square QR Code Camera Viewfinder */}
            {cameraActive && (
              <QrCameraScanner
                onScan={handleProcessScan}
                onClose={() => setCameraActive(false)}
                language={_language}
                themeColor="sky"
                title={_language === 'bn' ? 'গেট কিউআর ক্যামেরা' : 'Gate QR Camera'}
                paused={isResultPopupOpen || isProcessingScan}
              />
            )}

            {/* OPTION 2: REGISTRATION ID + QR TOKEN (Server-Verified Manual Entry) */}
            <div className="pt-2 border-t border-slate-100">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-sky-600" />
                  <span>Manual Verification (ID + Token)</span>
                </span>
                <span className="text-[10px] text-slate-500 font-medium">
                  Enter both credentials
                </span>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleProcessScan(scanInput, tokenInput);
                }}
                className="space-y-3"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Registration ID / Guest ID *
                    </label>
                    <div className="relative">
                      <input
                        type="text"
                        value={scanInput}
                        onChange={(e) => setScanInput(e.target.value)}
                        placeholder="e.g. PLSCF-2027-F8472 or GUEST-0001"
                        required
                        className="w-full pl-8 pr-3 py-2.5 rounded-xl border border-slate-300 text-xs font-mono uppercase tracking-wider focus:border-slate-900 focus:outline-hidden"
                      />
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-3" />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      QR Token *
                    </label>
                    <div className="relative">
                      <input
                        type="text"
                        value={tokenInput}
                        onChange={(e) => setTokenInput(e.target.value)}
                        placeholder="e.g. FJJG4G or GST-..."
                        maxLength={16}
                        className="w-full pl-8 pr-3 py-2.5 rounded-xl border border-slate-300 text-xs font-mono uppercase tracking-wider focus:border-slate-900 focus:outline-hidden"
                      />
                      <KeyRound className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-3" />
                    </div>
                  </div>
                </div>

                <button
                  type="submit"
                  className="w-full py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition-all cursor-pointer shadow-xs flex items-center justify-center gap-2"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
                  <span>Verify Pass (Student • Staff • Guest)</span>
                </button>
              </form>
            </div>

            {/* Quick Demo Test Buttons — dev-only */}
            {isDevTestBypassAllowed() && (
            <div className="pt-2 border-t border-slate-100">
              <span className="text-[11px] font-bold text-slate-500 block mb-2">
                Quick Test Tickets (Student • Staff • Guest):
              </span>
              <div className="flex flex-wrap gap-1.5">
                {[
                  { id: 'PLSCF-2026-F1001', token: 'A7K9M2', type: 'Student' },
                  { id: 'PLSCF-2026-F1002', token: 'R8W3N5', type: 'Student' },
                  { id: 'GUEST-0001', token: 'GST-9P2A7C-YFS', type: 'Guest' },
                ].map((demo) => (
                  <button
                    key={demo.id}
                    type="button"
                    onClick={() => {
                      setScanInput(demo.id);
                      setTokenInput(demo.token);
                      handleProcessScan(demo.id, demo.token);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-mono font-bold transition-colors cursor-pointer border border-slate-200 flex items-center gap-1"
                  >
                    <span>{demo.type === 'Guest' ? '👑' : '🎓'}</span>
                    <span>{demo.id}</span>
                  </button>
                ))}
              </div>
            </div>
            )}
          </div>
        </div>

        {/* Right Column: Visual Photo Verification & Dual Action Controls */}
        <div className="lg:col-span-7">
          {actionNotice && (
            <div
              className={`p-4 rounded-2xl mb-4 text-xs font-bold flex items-center gap-2.5 ${
                actionNotice.type === 'success'
                  ? 'bg-emerald-50 border border-emerald-300 text-emerald-900'
                  : 'bg-rose-50 border border-rose-300 text-rose-900'
              }`}
            >
              {actionNotice.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
              )}
              <span>{actionNotice.message}</span>
            </div>
          )}

          {scannedStudent ? (
            <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-200 shadow-xs space-y-6">
              {/* Visual Photo Comparison Card (Requirement 4.6) */}
              <div className="flex flex-col sm:flex-row items-center sm:items-start gap-5 pb-6 border-b border-slate-100 text-center sm:text-left">
                <div className="relative">
                  <img
                    src={scannedStudent.photoUrl || DEFAULT_STUDENT_AVATAR_PLACEHOLDER}
                    alt={scannedStudent.fullName}
                    className="w-28 h-36 object-cover rounded-2xl border-4 border-slate-200 shadow-md bg-slate-100"
                  />
                  <span className="absolute -bottom-2 inset-x-0 bg-slate-900 text-white text-[9px] font-bold uppercase tracking-wider py-0.5 text-center rounded-full">
                    Official Photo
                  </span>
                </div>

                <div className="space-y-1.5 flex-1 min-w-0">
                  <div className="flex items-center justify-center sm:justify-start gap-2">
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-slate-900 text-white">
                      {scannedStudent.participantType === 'guardian'
                        ? '👨‍👩‍👧 Parent / Guardian Pass'
                        : scannedStudent.category === 'former'
                        ? '🎓 Former Student'
                        : (scannedStudent.category as string) === 'staff' || (scannedStudent.category as string) === 'teacher'
                        ? '🛡️ Staff / Teacher'
                        : '🎓 Current Student'}
                    </span>
                    <span className="font-mono text-xs font-black text-emerald-700">
                      {scannedStudent.id}
                    </span>
                  </div>

                  <h3 className="text-2xl font-black text-slate-900 truncate">
                    {scannedStudent.fullName}
                  </h3>

                  <p className="text-xs text-slate-500 font-medium">
                    Graduation / Batch: <strong className="text-slate-800">{scannedStudent.batchName}</strong>
                    {scannedStudent.passingYear && ` (${scannedStudent.passingYear})`}
                  </p>

                  <div className="pt-1 flex items-center justify-center sm:justify-start gap-2 text-xs">
                    <span className="font-bold text-slate-500">TOKEN:</span>
                    <span className="font-mono font-black tracking-widest text-emerald-800 bg-emerald-50 px-2.5 py-0.5 rounded border border-emerald-300">
                      {scannedStudent.qrToken}
                    </span>
                  </div>

                  <div className="pt-2 flex items-center justify-center sm:justify-start gap-2">
                    <span
                      className={`px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider ${
                        isInside
                          ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                          : 'bg-slate-100 text-slate-700 border border-slate-300'
                      }`}
                    >
                      {isInside ? '● CURRENTLY INSIDE VENUE' : '○ CURRENTLY OUTSIDE'}
                    </span>

                    <span
                      className={`px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider ${
                        scannedStudent.paymentStatus === 'paid'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-rose-100 text-rose-800'
                      }`}
                    >
                      Payment: {scannedStudent.paymentStatus}
                    </span>
                  </div>
                </div>
              </div>

              {/* Instructions Callout */}
              <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center gap-3">
                <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
                <p>
                  <strong>Visual Verification Protocol:</strong> Staff must visually compare the student's face with the official registration photograph above before permitting entry.
                </p>
              </div>

              {/* Dual Gate Action Controls: ENTRY (Green) vs BACK (Red) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                <button
                  type="button"
                  onClick={() => handleGateAction('ENTRY')}
                  disabled={isInside || scannedStudent.paymentStatus !== 'paid'}
                  className={`py-4 px-6 rounded-2xl font-black text-sm tracking-wider uppercase flex items-center justify-center gap-2 transition-all shadow-md ${
                    !isInside && scannedStudent.paymentStatus === 'paid'
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer hover:shadow-lg ring-2 ring-emerald-400/50'
                      : 'bg-slate-200 text-slate-400 cursor-not-allowed opacity-60'
                  }`}
                  title={
                    !isInside
                      ? 'Mark ENTRY (Green): Allow event admission, meal & T-shirt distribution'
                      : 'Student already has ENTRY status'
                  }
                >
                  <UserCheck className="w-5 h-5" />
                  <span>[ RECORD ENTRY ]</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleGateAction('BACK')}
                  disabled={!isInside || scannedStudent.paymentStatus !== 'paid'}
                  className={`py-4 px-6 rounded-2xl font-black text-sm tracking-wider uppercase flex items-center justify-center gap-2 transition-all shadow-md ${
                    isInside && scannedStudent.paymentStatus === 'paid'
                      ? 'bg-rose-600 hover:bg-rose-700 text-white cursor-pointer hover:shadow-lg ring-2 ring-rose-400/50'
                      : 'bg-slate-200 text-slate-400 cursor-not-allowed opacity-60'
                  }`}
                  title={
                    isInside
                      ? 'Mark BACK (Red): Student exits venue, blocks meal & T-shirt collection'
                      : 'Student is not inside venue'
                  }
                >
                  <UserX className="w-5 h-5" />
                  <span>[ RECORD BACK ]</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="bg-slate-50 rounded-3xl p-12 border-2 border-dashed border-slate-200 text-center space-y-3">
              <ShieldCheck className="w-10 h-10 text-slate-300 mx-auto" />
              <h4 className="text-sm font-bold text-slate-700">Awaiting Gate Scan</h4>
              <p className="text-xs text-slate-400 max-w-sm mx-auto">
                Scan the student's QR pass or input their Registration ID to verify identity, compare photograph, and mark entry or exit.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Gate Events History Table */}
      <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-200 shadow-xs space-y-4">
        <div className="flex justify-between items-center border-b border-slate-100 pb-4">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-slate-500" />
            <h3 className="text-sm font-black text-slate-900 uppercase tracking-wider">
              Gate Entry & Exit History Log
            </h3>
          </div>
          <span className="text-xs font-bold text-slate-500 font-mono">
            {gateEvents.length} events
          </span>
        </div>

        {gateEvents.length === 0 ? (
          <p className="text-xs text-slate-400 py-6 text-center">
            No gate entry or exit events recorded yet.
          </p>
        ) : (
          <>
          {/* Desktop table */}
          <div className="hidden sm:block overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-bold uppercase text-[10px] tracking-wider">
                  <th className="py-2.5 px-3">Student ID</th>
                  <th className="py-2.5 px-3">Student Name</th>
                  <th className="py-2.5 px-3">Event</th>
                  <th className="py-2.5 px-3">Gate Station</th>
                  <th className="py-2.5 px-3">Staff Incharge</th>
                  <th className="py-2.5 px-3">Timestamp</th>
                  <th className="py-2.5 px-3">Status</th>
                  {isSuperAdmin && <th className="py-2.5 px-3 text-right">Admin Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paginate(gateEvents, logPage, logPageSize).map((evt) => (
                  <tr key={evt.id} className="hover:bg-slate-50 transition-colors">
                    <td className="py-2.5 px-3 font-mono font-bold text-slate-900">
                      {evt.registrationId}
                    </td>
                    <td className="py-2.5 px-3 font-semibold text-slate-800">
                      {evt.studentName}
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider ${
                          evt.eventType === 'ENTRY'
                            ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                            : 'bg-rose-100 text-rose-800 border border-rose-300'
                        }`}
                      >
                        {evt.eventType}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-slate-600">{evt.gateId}</td>
                    <td className="py-2.5 px-3 text-slate-600">{evt.staffName}</td>
                    <td className="py-2.5 px-3 text-slate-500 font-mono text-[11px]">
                      {new Date(evt.timestamp).toLocaleTimeString()}
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                          evt.status === 'APPROVED'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-rose-100 text-rose-800'
                        }`}
                      >
                        {evt.status}
                      </span>
                    </td>
                    {isSuperAdmin && (
                      <td className="py-2.5 px-3 text-right">
                        <button
                          onClick={() => {
                            setSelectedEventForCorrection(evt);
                            setNewCorrectionStatus(evt.status === 'APPROVED' ? 'DENIED' : 'APPROVED');
                          }}
                          className="text-xs text-indigo-600 hover:text-indigo-800 font-bold flex items-center gap-1 ml-auto cursor-pointer"
                        >
                          <Edit3 className="w-3 h-3" />
                          <span>Correct</span>
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <div className="sm:hidden space-y-2.5">
            {paginate(gateEvents, logPage, logPageSize).map((evt) => (
              <div key={evt.id} className="rounded-xl border border-slate-200 bg-white p-3 space-y-2 shadow-xs">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="font-mono font-bold text-slate-900 text-xs">{evt.registrationId}</p>
                    <p className="text-xs font-semibold text-slate-700">{evt.studentName}</p>
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider ${evt.eventType === 'ENTRY' ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' : 'bg-rose-100 text-rose-800 border border-rose-300'}`}>
                      {evt.eventType}
                    </span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${evt.status === 'APPROVED' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`}>
                      {evt.status}
                    </span>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-1 text-[10px] text-slate-500">
                  <div><span className="uppercase tracking-wider block">Gate</span><p className="text-slate-700 font-semibold">{evt.gateId}</p></div>
                  <div><span className="uppercase tracking-wider block">Staff</span><p className="text-slate-700 font-semibold">{evt.staffName}</p></div>
                  <div><span className="uppercase tracking-wider block">Time</span><p className="text-slate-700 font-mono">{new Date(evt.timestamp).toLocaleTimeString()}</p></div>
                </div>
                {isSuperAdmin && (
                  <button
                    onClick={() => { setSelectedEventForCorrection(evt); setNewCorrectionStatus(evt.status === 'APPROVED' ? 'DENIED' : 'APPROVED'); }}
                    className="w-full py-2.5 rounded-lg border border-indigo-200 text-indigo-600 text-xs font-bold flex items-center justify-center gap-1.5 min-h-[44px]"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    Correct Status
                  </button>
                )}
              </div>
            ))}
          </div>
          </>
        )}

        {/* Global Pagination */}
        <GlobalPagination
          currentPage={logPage}
          totalRecords={gateEvents.length}
          pageSize={logPageSize}
          onPageChange={setLogPage}
          onPageSizeChange={setLogPageSize}
        />
      </div>

      {/* Super Admin Correction Modal with Mandatory Audit Reason */}
      {selectedEventForCorrection && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <Shield className="w-5 h-5 text-indigo-600" />
                <h3 className="font-bold text-sm text-slate-900">
                  Super Admin Gate Record Correction
                </h3>
              </div>
              <button
                onClick={() => setSelectedEventForCorrection(null)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="text-xs text-slate-600 space-y-1 bg-slate-50 p-3 rounded-2xl border border-slate-200">
              <p>Student: <strong>{selectedEventForCorrection.studentName}</strong> ({selectedEventForCorrection.registrationId})</p>
              <p>Action: <strong>{selectedEventForCorrection.eventType}</strong> at {selectedEventForCorrection.gateId}</p>
              <p>Current Status: <strong>{selectedEventForCorrection.status}</strong></p>
            </div>

            <form onSubmit={handleSaveAdminCorrection} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">New Status</label>
                <select
                  value={newCorrectionStatus}
                  onChange={(e) => setNewCorrectionStatus(e.target.value as any)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold"
                >
                  <option value="REVISED">REVISED (Revise entry/exit state)</option>
                  <option value="DENIED">DENIED (Cancel scan)</option>
                  <option value="APPROVED">APPROVED (Confirm valid scan)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Mandatory Audit Reason *
                </label>
                <textarea
                  value={correctionReason}
                  onChange={(e) => setCorrectionReason(e.target.value)}
                  placeholder="State the verifiable reason for correcting this gate record (e.g. accidental double-tap or emergency exit bypass)..."
                  required
                  rows={3}
                  className="w-full p-3 rounded-xl border border-slate-300 text-xs focus:border-indigo-600 focus:outline-hidden"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSelectedEventForCorrection(null)}
                  className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer"
                >
                  Save & Log Correction
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* ── HIGH-VISIBILITY POPUP SCREEN FOR SCANNED OUTPUT ── */}
      {isResultPopupOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-md animate-backdrop-in overflow-y-auto">
          <div
            className="relative w-full max-w-lg bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden animate-pop-in my-auto"
            role="dialog"
            aria-modal="true"
          >
            {/* Modal Header Bar */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 bg-gradient-to-r from-slate-900 to-sky-950 text-white">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-sky-500/20 border border-sky-400/30">
                  <ShieldCheck className="w-5 h-5 text-sky-300" />
                </div>
                <div>
                  <h3 className="text-sm font-black tracking-wide">
                    {_language === 'bn' ? 'গেট নিরাপত্তা যাচাই ফলাফল' : 'Gate Access Security Result'}
                  </h3>
                  <span className="text-[10px] text-slate-300 font-mono">
                    Official Reunion 2026/2027 Security Gate
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setIsResultPopupOpen(false);
                  setScannedStudent(null);
                  setActionNotice(null);
                }}
                className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer"
                title="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Body Content */}
            <div className="p-6 space-y-5 max-h-[80vh] overflow-y-auto">
              {/* Feedback Alert Notice */}
              {actionNotice && (
                <div
                  className={`p-4 rounded-2xl text-xs font-bold flex items-center gap-2.5 ${
                    actionNotice.type === 'success'
                      ? 'bg-emerald-50 border border-emerald-300 text-emerald-900'
                      : 'bg-rose-50 border border-rose-300 text-rose-900'
                  }`}
                >
                  {actionNotice.type === 'success' ? (
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                  ) : (
                    <XCircle className="w-5 h-5 text-rose-600 shrink-0" />
                  )}
                  <span>{actionNotice.message}</span>
                </div>
              )}

              {/* GUEST PASS ACTIVATION POPUP (Requirement 3) */}
              {scannedGuest ? (
                <div className="space-y-4">
                  {/* Guest Badge & Status */}
                  <div className="bg-gradient-to-br from-amber-500/10 via-purple-500/10 to-indigo-500/10 rounded-2xl p-5 border-2 border-amber-300 shadow-sm">
                    <div className="flex items-center justify-between pb-3 border-b border-amber-200/60 mb-3">
                      <div className="flex items-center gap-2">
                        <div className="w-9 h-9 rounded-xl bg-amber-500 text-slate-950 flex items-center justify-center font-black shadow-sm">
                          <Crown className="w-5 h-5" />
                        </div>
                        <div>
                          <span className="text-[10px] font-black uppercase tracking-wider text-amber-800 block">
                            Police Lines Reunion 2027
                          </span>
                          <h4 className="text-sm font-black text-slate-900">
                            OFFICIAL GUEST PASS
                          </h4>
                        </div>
                      </div>

                      <span
                        className={`px-3 py-1 rounded-full text-xs font-black uppercase tracking-wider ${
                          scannedGuest.status === 'ACTIVE'
                            ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                            : 'bg-amber-100 text-amber-800 border border-amber-300'
                        }`}
                      >
                        {scannedGuest.status}
                      </span>
                    </div>

                    {/* Guest Identification Info */}
                    <div className="grid grid-cols-2 gap-3 text-xs">
                      <div>
                        <span className="text-[10px] font-bold text-slate-500 uppercase block">Guest ID</span>
                        <span className="font-mono font-black text-slate-900 text-sm">{scannedGuest.id}</span>
                      </div>
                      <div>
                        <span className="text-[10px] font-bold text-slate-500 uppercase block">Registration No.</span>
                        <span className="font-mono font-bold text-slate-800 text-xs">{scannedGuest.regNumber}</span>
                      </div>
                      <div>
                        <span className="text-[10px] font-bold text-slate-500 uppercase block">Category</span>
                        <span className="font-bold text-indigo-900">{scannedGuest.category}</span>
                      </div>
                      <div>
                        <span className="text-[10px] font-bold text-slate-500 uppercase block">Secure Token</span>
                        <span className="font-mono font-bold text-amber-900 bg-amber-100 px-2 py-0.5 rounded border border-amber-200">
                          {scannedGuest.token}
                        </span>
                      </div>
                    </div>

                    {/* Activation Metadata */}
                    <div className="mt-4 pt-3 border-t border-amber-200/60 bg-white/80 rounded-xl p-3 space-y-1 text-[11px] text-slate-600">
                      <div className="flex justify-between">
                        <span className="font-bold text-slate-500">Gate Location:</span>
                        <span className="font-semibold text-slate-800">{scannedGuest.activatedGate || staffUser.assignedGate || 'Main Gate 01'}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="font-bold text-slate-500">Authorized Operator:</span>
                        <span className="font-semibold text-slate-800">{scannedGuest.activatedByStaffName || staffUser.fullName}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="font-bold text-slate-500">Activation Time:</span>
                        <span className="font-mono font-semibold text-slate-800">
                          {scannedGuest.activatedAt ? new Date(scannedGuest.activatedAt).toLocaleString() : new Date().toLocaleString()}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Guest Eligible Facilities & Restrictions */}
                  <div className="bg-slate-50 rounded-2xl p-4 border border-slate-200 space-y-2">
                    <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 block">
                      Guest Facility Entitlements
                    </span>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-xs">
                      <div className="bg-white p-2 rounded-xl border border-emerald-200 text-emerald-800">
                        <Utensils className="w-4 h-4 mx-auto mb-1 text-emerald-600" />
                        <span className="font-bold block text-[11px]">Breakfast</span>
                        <span className="text-[9px] font-bold uppercase text-emerald-600">Eligible</span>
                      </div>
                      <div className="bg-white p-2 rounded-xl border border-emerald-200 text-emerald-800">
                        <Utensils className="w-4 h-4 mx-auto mb-1 text-emerald-600" />
                        <span className="font-bold block text-[11px]">Lunch</span>
                        <span className="text-[9px] font-bold uppercase text-emerald-600">Eligible</span>
                      </div>
                      <div className="bg-white p-2 rounded-xl border border-emerald-200 text-emerald-800">
                        <Utensils className="w-4 h-4 mx-auto mb-1 text-emerald-600" />
                        <span className="font-bold block text-[11px]">Dinner</span>
                        <span className="text-[9px] font-bold uppercase text-emerald-600">Eligible</span>
                      </div>
                      <div className="bg-rose-50 p-2 rounded-xl border border-rose-200 text-rose-800">
                        <Ban className="w-4 h-4 mx-auto mb-1 text-rose-600" />
                        <span className="font-bold block text-[11px]">Dress / Gift</span>
                        <span className="text-[9px] font-black uppercase text-rose-600">Not Eligible</span>
                      </div>
                    </div>
                  </div>

                  {/* Immediate Action Completed Alert */}
                  <div className="p-3.5 rounded-xl bg-emerald-500 text-slate-950 font-black text-xs text-center flex items-center justify-center gap-2 shadow-sm">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>{guestNotice?.message || 'GUEST CARD ACTIVATED SUCCESSFULLY'}</span>
                  </div>
                </div>
              ) : guestNotice?.type === 'error' ? (
                <div className="p-6 text-center space-y-3">
                  <div className="w-12 h-12 rounded-2xl bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center mx-auto">
                    <XCircle className="w-6 h-6" />
                  </div>
                  <h4 className="text-base font-bold text-slate-900">
                    Guest Pass Verification Failed
                  </h4>
                  <p className="text-xs text-rose-600 font-semibold leading-relaxed">
                    {guestNotice.message}
                  </p>
                </div>
              ) : scannedStudent ? (
                <>
                  {/* Student Profile Card */}
                  <div className="flex items-start gap-4 pb-5 border-b border-slate-100">
                    <img
                      src={scannedStudent.photoUrl || DEFAULT_STUDENT_AVATAR_PLACEHOLDER}
                      alt={scannedStudent.fullName}
                      className="w-20 h-24 object-cover rounded-2xl border-2 border-slate-200 shadow-xs bg-slate-100 shrink-0"
                    />

                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-slate-900 text-white">
                          {scannedStudent.participantType === 'guardian'
                            ? '👨‍👩‍👧 Parent / Guardian Pass'
                            : scannedStudent.category === 'former'
                            ? '🎓 Former Student'
                            : (scannedStudent.category as string) === 'staff' || (scannedStudent.category as string) === 'teacher'
                            ? '🛡️ Staff / Teacher'
                            : '🎓 Current Student'}
                        </span>
                        <span className="font-mono text-xs font-black text-sky-700">
                          {scannedStudent.id}
                        </span>
                      </div>

                      <h4 className="text-lg font-black text-slate-900 truncate">
                        {scannedStudent.fullName}
                      </h4>

                      <p className="text-xs text-slate-500 font-medium">
                        Batch: <span className="font-bold text-slate-800">{scannedStudent.batchName}</span>
                        {scannedStudent.passingYear && ` • Passing Year: ${scannedStudent.passingYear}`}
                      </p>

                      <div className="pt-1 flex items-center gap-2 text-xs">
                        <span className="font-bold text-slate-500">TOKEN:</span>
                        <span className="font-mono font-black tracking-widest text-amber-900 bg-amber-100/80 px-2.5 py-0.5 rounded border border-amber-300">
                          {scannedStudent.qrToken}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Gate State & Location Callout Box */}
                  <div
                    className={`p-4 rounded-2xl border flex items-center justify-between ${
                      isInside
                        ? 'bg-emerald-50 border-emerald-300'
                        : EventStore.getStudentGateStatus(scannedStudent.id) === 'BACK'
                        ? 'bg-rose-50 border-rose-300'
                        : 'bg-slate-100 border-slate-300'
                    }`}
                  >
                    <div>
                      <span className="text-[10px] uppercase font-bold text-slate-500 tracking-wider block">
                        Gate Status
                      </span>
                      <span className="text-base font-black flex items-center gap-1.5 mt-0.5">
                        {isInside ? (
                          <span className="text-emerald-700 flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
                            <span>ENTRY (Inside Event - GREEN)</span>
                          </span>
                        ) : EventStore.getStudentGateStatus(scannedStudent.id) === 'BACK' ? (
                          <span className="text-rose-700 flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse" />
                            <span>BACK (Exited Event - RED)</span>
                          </span>
                        ) : (
                          <span className="text-slate-600 flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-full bg-slate-400" />
                            <span>NOT ENTERED (Neutral)</span>
                          </span>
                        )}
                      </span>
                    </div>

                    <div className="text-right">
                      <span className="text-[10px] font-bold text-slate-400 uppercase block">Ticket</span>
                      <span className="inline-block px-2.5 py-0.5 rounded-full text-xs font-bold uppercase tracking-wider bg-emerald-100 text-emerald-800">
                        {scannedStudent.paymentStatus}
                      </span>
                    </div>
                  </div>

                  {/* Gate Dual Actions: Record Entry / Record Back */}
                  <div className="grid grid-cols-2 gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => handleGateAction('ENTRY')}
                      disabled={isInside}
                      className={`py-3.5 px-4 rounded-2xl font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-all ${
                        isInside
                          ? 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed opacity-60'
                          : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-lg shadow-emerald-600/25 cursor-pointer active:scale-[0.98]'
                      }`}
                    >
                      <UserCheck className="w-4 h-4" />
                      <span>{isInside ? 'Already Inside' : 'Record Entry'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleGateAction('BACK')}
                      disabled={!isInside}
                      className={`py-3.5 px-4 rounded-2xl font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-all ${
                        !isInside
                          ? 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed opacity-60'
                          : 'bg-rose-600 hover:bg-rose-700 text-white shadow-lg shadow-rose-600/25 cursor-pointer active:scale-[0.98]'
                      }`}
                    >
                      <UserX className="w-4 h-4" />
                      <span>{!isInside ? 'Already Outside' : 'Record Back'}</span>
                    </button>
                  </div>
                </>
              ) : (
                /* Ticket Not Found State */
                <div className="p-6 text-center space-y-3">
                  <div className="w-12 h-12 rounded-2xl bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center mx-auto">
                    <XCircle className="w-6 h-6" />
                  </div>
                  <h4 className="text-base font-bold text-slate-900">
                    {_language === 'bn' ? 'কোনো টিকিট পাওয়া যায়নি' : 'Ticket Not Found'}
                  </h4>
                  <p className="text-xs text-slate-500 leading-relaxed">
                    Please verify the QR code image or check the registration ID number.
                  </p>
                </div>
              )}

              {/* Close / Scan Next Student Button */}
              <button
                type="button"
                onClick={() => {
                  setIsResultPopupOpen(false);
                  setScannedStudent(null);
                  setActionNotice(null);
                }}
                className="w-full py-3 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs transition-colors cursor-pointer"
              >
                {_language === 'bn' ? 'পরবর্তী টিকিট স্ক্যান করুন' : 'Scan Next Student / Close'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
