import { supabase } from './supabase';

export interface PublicReunionStats {
  totalRegistered: number;
  paidParticipants?: number;
  unpaidParticipants?: number;
  totalStudents: number;
  formerStudents: number;
  currentStudents: number;
  guardians: number;
  batchesRepresented: number;
  updatedAt: string;
}

export type ReunionStatsLoadStatus = 'loading' | 'ready' | 'error';

export interface ReunionStatsSnapshot {
  status: ReunionStatsLoadStatus;
  stats: PublicReunionStats | null;
  error: string | null;
}

type StatsListener = (snapshot: ReunionStatsSnapshot) => void;

const STATS_POLL_INTERVAL_MS = 15000;

export function normalizePublicReunionStats(raw: unknown): PublicReunionStats | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const hasAnyCoreField =
    obj.total_registered !== undefined ||
    obj.totalRegistered !== undefined ||
    obj.total_students !== undefined ||
    obj.totalStudents !== undefined ||
    obj.former_students !== undefined ||
    obj.formerStudents !== undefined ||
    obj.current_students !== undefined ||
    obj.currentStudents !== undefined;
  if (!hasAnyCoreField) {
    return null;
  }
  const toNonNegInt = (val: unknown): number => {
    const n = Number(val);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
  };

  const formerStudents = toNonNegInt(obj.former_students ?? obj.formerStudents);
  const currentStudents = toNonNegInt(obj.current_students ?? obj.currentStudents);
  const guardians = toNonNegInt(obj.guardians ?? obj.guardian_registrations ?? obj.guardianCount ?? 0);
  const hasExplicitTotalStudents = obj.total_students !== undefined || obj.totalStudents !== undefined;
  const totalStudents = hasExplicitTotalStudents
    ? toNonNegInt(obj.total_students ?? obj.totalStudents)
    : formerStudents + currentStudents;
  const hasExplicitTotalRegistered = obj.total_registered !== undefined || obj.totalRegistered !== undefined;
  const totalRegistered = hasExplicitTotalRegistered
    ? toNonNegInt(obj.total_registered ?? obj.totalRegistered)
    : totalStudents + guardians;

  const normalized: PublicReunionStats = {
    totalRegistered,
    totalStudents,
    formerStudents,
    currentStudents,
    guardians,
    batchesRepresented: toNonNegInt(obj.batches_represented ?? obj.batchesRepresented),
    updatedAt: typeof obj.updated_at === 'string' ? obj.updated_at : new Date().toISOString(),
  };
  if (obj.paid_participants !== undefined || obj.paidParticipants !== undefined) {
    normalized.paidParticipants = toNonNegInt(obj.paid_participants ?? obj.paidParticipants);
  }
  if (obj.unpaid_participants !== undefined || obj.unpaidParticipants !== undefined) {
    normalized.unpaidParticipants = toNonNegInt(obj.unpaid_participants ?? obj.unpaidParticipants);
  }
  return normalized;
}

export class ReunionStatsService {
  private static snapshot: ReunionStatsSnapshot = {
    status: 'loading',
    stats: null,
    error: null,
  };
  private static listeners = new Set<StatsListener>();
  private static inflight: Promise<ReunionStatsSnapshot> | null = null;
  private static syncRefCount = 0;
  private static pollTimer: ReturnType<typeof setInterval> | null = null;
  private static requestSeq = 0;
  private static latestAppliedSeq = 0;

  static getSnapshot(): ReunionStatsSnapshot {
    return { ...this.snapshot };
  }

  static subscribe(listener: StatsListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private static emit(next: ReunionStatsSnapshot): void {
    this.snapshot = next;
    this.listeners.forEach((cb) => {
      try {
        cb({ ...next });
      } catch {
        // Ignore subscriber listener exceptions
      }
    });
  }

  static async fetchFromSupabase(): Promise<ReunionStatsSnapshot> {
    if (this.inflight) {
      return this.inflight;
    }

    if (this.snapshot.stats === null && this.snapshot.status !== 'loading') {
      this.emit({ status: 'loading', stats: null, error: null });
    }

    const seq = ++this.requestSeq;
    this.inflight = (async () => {
      try {
        const { data, error } = await supabase.rpc('rpc_get_public_reunion_stats');
        if (seq < this.latestAppliedSeq) {
          return this.snapshot;
        }
        if (error) {
          const next: ReunionStatsSnapshot = {
            status: this.snapshot.stats ? 'ready' : 'error',
            stats: this.snapshot.stats,
            error: error.message || 'Unable to fetch live registration stats from Supabase.',
          };
          this.latestAppliedSeq = seq;
          this.emit(next);
          return next;
        }

        const parsed = normalizePublicReunionStats(data);
        if (!parsed) {
          const next: ReunionStatsSnapshot = {
            status: this.snapshot.stats ? 'ready' : 'error',
            stats: this.snapshot.stats,
            error: 'Invalid reunion stats payload returned from Supabase.',
          };
          this.latestAppliedSeq = seq;
          this.emit(next);
          return next;
        }

        const next: ReunionStatsSnapshot = {
          status: 'ready',
          stats: parsed,
          error: null,
        };
        this.latestAppliedSeq = seq;
        this.emit(next);
        return next;
      } catch (err: any) {
        if (seq < this.latestAppliedSeq) {
          return this.snapshot;
        }
        const next: ReunionStatsSnapshot = {
          status: this.snapshot.stats ? 'ready' : 'error',
          stats: this.snapshot.stats,
          error: err?.message || 'Network error while fetching reunion stats.',
        };
        this.latestAppliedSeq = seq;
        this.emit(next);
        return next;
      } finally {
        this.inflight = null;
      }
    })();

    return this.inflight;
  }

  static initLiveSync(): () => void {
    this.syncRefCount += 1;
    void this.fetchFromSupabase();

    if (typeof window === 'undefined' || this.syncRefCount > 1) {
      return () => {
        this.syncRefCount = Math.max(0, this.syncRefCount - 1);
      };
    }

    const handleRefresh = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void this.fetchFromSupabase();
    };

    const handleFocus = () => {
      void this.fetchFromSupabase();
    };

    const handleRegUpdated = () => {
      void this.fetchFromSupabase();
    };

    let bc: BroadcastChannel | null = null;
    if ('BroadcastChannel' in window) {
      try {
        bc = new BroadcastChannel('plscf_realtime_events');
        bc.onmessage = (evt) => {
          if (evt.data?.type === 'plscf_registration_updated') {
            void this.fetchFromSupabase();
          }
        };
      } catch {
        bc = null;
      }
    }

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleRefresh);
    }
    window.addEventListener('focus', handleFocus);
    window.addEventListener('plscf_registration_updated', handleRegUpdated);

    this.pollTimer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void this.fetchFromSupabase();
      }
    }, STATS_POLL_INTERVAL_MS);

    let realtimeDebounceTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleRealtimeFetch = () => {
      if (realtimeDebounceTimer) {
        clearTimeout(realtimeDebounceTimer);
      }
      realtimeDebounceTimer = setTimeout(() => {
        realtimeDebounceTimer = null;
        void this.fetchFromSupabase();
      }, 150);
    };

    let realtimeChannel: any = null;
    try {
      realtimeChannel = supabase
        .channel('public_reunion_stats_live_sync')
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'registrations_2027' },
          scheduleRealtimeFetch
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'guardian_registrations_2027' },
          scheduleRealtimeFetch
        )
        .subscribe();
    } catch {
      realtimeChannel = null;
    }

    return () => {
      this.syncRefCount = Math.max(0, this.syncRefCount - 1);
      if (this.syncRefCount === 0) {
        if (realtimeDebounceTimer) {
          clearTimeout(realtimeDebounceTimer);
          realtimeDebounceTimer = null;
        }
        if (typeof document !== 'undefined') {
          document.removeEventListener('visibilitychange', handleRefresh);
        }
        window.removeEventListener('focus', handleFocus);
        window.removeEventListener('plscf_registration_updated', handleRegUpdated);
        if (bc) {
          try {
            bc.close();
          } catch {}
        }
        if (this.pollTimer) {
          clearInterval(this.pollTimer);
          this.pollTimer = null;
        }
        if (realtimeChannel) {
          try {
            supabase.removeChannel(realtimeChannel);
          } catch {}
          realtimeChannel = null;
        }
      }
    };
  }
}
