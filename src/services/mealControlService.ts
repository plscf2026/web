/**
 * Meal Time & Scanner Control System Service
 * Police Lines School & College, Faridpur — Grand Reunion 2027
 *
 * Manages Breakfast, Lunch, and Dinner time windows, 3 scanner modes
 * (SCHEDULED, MANUAL_ON, MANUAL_OFF), master enabled toggle,
 * authoritative persistence to Supabase (`meal_scanner_controls`),
 * and multi-device Realtime synchronization across scanners and admin views.
 */

import { supabase } from './supabase';
import {
  MealType,
  MealScannerMode,
  MealCloudStatusSnapshot,
  SingleMealSchedule,
  MealScheduleConfig,
  MealScannerStatus,
  DEFAULT_MEAL_SCHEDULE_CONFIG,
  evaluateMealScannerStatus,
  normalizeTimeHHMM,
} from '../types/mealControl';

const STORAGE_KEY = 'plscf_meal_scanner_controls_v1';
const BROADCAST_CHANNEL_NAME = 'plscf_meal_control_broadcast_v1';
export const EVENT_MEAL_CONTROL_SYNC = 'plscf_meal_control_sync';
export const EVENT_MEAL_CLOUD_STATUS = 'plscf_meal_cloud_status';

export interface MealUpdatePersistenceResult {
  success: boolean;
  persisted: boolean;
  config: MealScheduleConfig;
  error?: string;
}

function rowToSingleSchedule(
  row: any,
  fallback: SingleMealSchedule
): SingleMealSchedule {
  const m = String(row?.meal_type || fallback.mealType).toLowerCase() as MealType;
  const rawMode = String(row?.mode || fallback.mode).toUpperCase();
  const mode: MealScannerMode =
    rawMode === 'MANUAL_ON' || rawMode === 'MANUAL_OFF' || rawMode === 'SCHEDULED'
      ? rawMode
      : fallback.mode;

  return {
    mealType: m,
    startTime: normalizeTimeHHMM(row?.start_time, fallback.startTime),
    endTime: normalizeTimeHHMM(row?.end_time, fallback.endTime),
    mode,
    enabled: row?.enabled !== undefined ? Boolean(row.enabled) : fallback.enabled,
    updatedBy: row?.updated_by || fallback.updatedBy,
    updatedAt: row?.updated_at || fallback.updatedAt,
  };
}

export class MealControlService {
  private static cachedConfig: MealScheduleConfig | null = null;
  private static realtimeSubscription: any = null;
  private static realtimeRefCount = 0;
  private static authSubscription: { unsubscribe: () => void } | null = null;
  private static broadcastChannel: BroadcastChannel | null = null;
  private static pollTimer: ReturnType<typeof setInterval> | null = null;
  private static visibilityHandler: (() => void) | null = null;
  private static storageHandler: ((e: StorageEvent) => void) | null = null;
  private static onlineHandler: (() => void) | null = null;
  private static inFlightSync: Promise<MealScheduleConfig> | null = null;
  private static lastSyncedMs = 0;

  private static cloudStatus: MealCloudStatusSnapshot = {
    state: 'LOCAL',
    realtimeConnected: false,
    lastSyncedAt: null,
    error: null,
  };

  private static setCloudStatus(patch: Partial<MealCloudStatusSnapshot>): void {
    this.cloudStatus = { ...this.cloudStatus, ...patch };
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent(EVENT_MEAL_CLOUD_STATUS, { detail: this.cloudStatus })
      );
    }
  }

  static getCloudStatus(): MealCloudStatusSnapshot {
    return this.cloudStatus;
  }

  /**
   * Synchronously retrieve current meal configuration from memory / localStorage cache
   */
  static getScheduleConfig(): MealScheduleConfig {
    if (this.cachedConfig) {
      return this.cachedConfig;
    }

    if (typeof window !== 'undefined') {
      try {
        const stored = localStorage.getItem(STORAGE_KEY);
        if (stored) {
          const parsed = JSON.parse(stored);
          if (parsed.breakfast && parsed.lunch && parsed.dinner) {
            this.cachedConfig = {
              ...DEFAULT_MEAL_SCHEDULE_CONFIG,
              ...parsed,
            };
            return this.cachedConfig!;
          }
        }
      } catch (err) {
        console.warn('[MealControlService] Failed to read from localStorage:', err);
      }
    }

    this.cachedConfig = { ...DEFAULT_MEAL_SCHEDULE_CONFIG };
    return this.cachedConfig;
  }

  /**
   * Retrieve single meal schedule
   */
  static getSingleSchedule(mealType: MealType): SingleMealSchedule {
    const config = this.getScheduleConfig();
    return config[mealType] || DEFAULT_MEAL_SCHEDULE_CONFIG[mealType];
  }

  /**
   * Save configuration to memory, localStorage, custom DOM event & BroadcastChannel
   */
  static saveScheduleConfig(
    config: MealScheduleConfig,
    options?: { skipBroadcast?: boolean }
  ): void {
    this.cachedConfig = config;
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
        window.dispatchEvent(
          new CustomEvent(EVENT_MEAL_CONTROL_SYNC, { detail: config })
        );
        if (!options?.skipBroadcast) {
          this.postCrossTabBroadcast(config);
        }
      } catch (err) {
        console.warn('[MealControlService] Failed to persist to localStorage:', err);
      }
    }
  }

  private static postCrossTabBroadcast(config: MealScheduleConfig): void {
    if (typeof window === 'undefined' || !('BroadcastChannel' in window)) return;
    try {
      if (!this.broadcastChannel) {
        this.broadcastChannel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
      }
      this.broadcastChannel.postMessage({ type: 'SYNC_CONFIG', config });
    } catch {
      // Ignore BroadcastChannel restriction in isolated environments
    }
  }

  /**
   * Evaluate whether a meal scanner is currently active or timed out
   */
  static evaluateMealStatus(
    mealType: MealType,
    now: Date = new Date()
  ): MealScannerStatus {
    const schedule = this.getSingleSchedule(mealType);
    return evaluateMealScannerStatus(mealType, schedule, now);
  }

  /**
   * Quick boolean check: is the meal scanner open?
   */
  static isMealScannerOpen(mealType: MealType, now: Date = new Date()): boolean {
    return this.evaluateMealStatus(mealType, now).isOpen;
  }

  /**
   * Authoritative write to Supabase (`rpc_update_meal_schedule`, fallback to table upsert)
   * Returns `{ success, persisted, config, error }` so admin UI never silently fakes success.
   */
  static async saveMealControlChange(
    mealType: MealType,
    updates: Partial<SingleMealSchedule>,
    adminName: string = 'Super Admin'
  ): Promise<MealUpdatePersistenceResult> {
    const previousConfig = this.getScheduleConfig();
    const existing = previousConfig[mealType];

    const updatedMeal: SingleMealSchedule = {
      ...existing,
      ...updates,
      startTime: normalizeTimeHHMM(updates.startTime ?? existing.startTime, existing.startTime),
      endTime: normalizeTimeHHMM(updates.endTime ?? existing.endTime, existing.endTime),
      updatedBy: adminName,
      updatedAt: new Date().toISOString(),
    };

    const optimisticConfig: MealScheduleConfig = {
      ...previousConfig,
      [mealType]: updatedMeal,
      lastUpdated: new Date().toISOString(),
    };

    // Update local cache immediately for UI responsiveness & synchronous unit tests
    this.saveScheduleConfig(optimisticConfig);
    this.setCloudStatus({ state: 'SYNCING', error: null });

    try {
      const rpcRes = await supabase.rpc('rpc_update_meal_schedule', {
        p_meal_type: mealType,
        p_start_time: updatedMeal.startTime,
        p_end_time: updatedMeal.endTime,
        p_mode: updatedMeal.mode,
        p_enabled: updatedMeal.enabled,
        p_updated_by: adminName,
      });

      if (!rpcRes.error && rpcRes.data?.success && rpcRes.data?.schedule) {
        const authoritativeRow = rowToSingleSchedule(rpcRes.data.schedule, updatedMeal);
        const authoritativeConfig: MealScheduleConfig = {
          ...this.getScheduleConfig(),
          [mealType]: authoritativeRow,
          lastUpdated: authoritativeRow.updatedAt || new Date().toISOString(),
        };
        this.lastSyncedMs = Date.now();
        this.saveScheduleConfig(authoritativeConfig);
        this.setCloudStatus({
          state: 'LIVE',
          lastSyncedAt: this.cachedConfig?.lastUpdated || new Date().toISOString(),
          error: null,
        });
        return {
          success: true,
          persisted: true,
          config: authoritativeConfig,
        };
      }

      // Check explicit RPC business/auth rejection vs missing RPC
      if (!rpcRes.error && rpcRes.data && rpcRes.data.success === false) {
        const errMsg = rpcRes.data.error || 'Supabase rejected meal scanner control update.';
        this.saveScheduleConfig(previousConfig);
        this.setCloudStatus({ state: 'ERROR', error: errMsg });
        return {
          success: false,
          persisted: false,
          config: previousConfig,
          error: errMsg,
        };
      }

      // If RPC itself failed with network error vs SQL/RLS error:
      const rpcMsg = rpcRes.error?.message || 'Failed to persist schedule update to Supabase.';
      const isNetworkFailure =
        rpcMsg.toLowerCase().includes('fetch failed') ||
        rpcMsg.toLowerCase().includes('failed to fetch') ||
        rpcMsg.toLowerCase().includes('network');

      if (!isNetworkFailure && rpcRes.error?.code === 'PGRST202') {
        // Fallback direct table upsert only if RPC not registered in PostgREST cache
        const { data: upData, error: upsertErr } = await supabase
          .from('meal_scanner_controls')
          .upsert({
            id: mealType,
            meal_type: mealType,
            start_time: updatedMeal.startTime,
            end_time: updatedMeal.endTime,
            mode: updatedMeal.mode,
            enabled: updatedMeal.enabled,
            updated_by: adminName,
            updated_at: updatedMeal.updatedAt,
          })
          .select('*')
          .maybeSingle();

        if (!upsertErr) {
          const authMeal = upData ? rowToSingleSchedule(upData, updatedMeal) : updatedMeal;
          const authConfig: MealScheduleConfig = {
            ...this.getScheduleConfig(),
            [mealType]: authMeal,
            lastUpdated: new Date().toISOString(),
          };
          this.lastSyncedMs = Date.now();
          this.saveScheduleConfig(authConfig);
          this.setCloudStatus({
            state: 'LIVE',
            lastSyncedAt: authConfig.lastUpdated,
            error: null,
          });
          return { success: true, persisted: true, config: authConfig };
        }
      }

      if (!isNetworkFailure) {
        // DB / RLS / Authorization failure in live Supabase: roll back optimistic UI state
        this.saveScheduleConfig(previousConfig);
      }
      this.setCloudStatus({ state: 'ERROR', error: rpcMsg });
      return {
        success: false,
        persisted: false,
        config: isNetworkFailure ? optimisticConfig : previousConfig,
        error: rpcMsg,
      };
    } catch (e: any) {
      const msg = e?.message || 'Cloud sync error while saving meal scanner control.';
      const isNetworkFailure =
        msg.toLowerCase().includes('fetch failed') ||
        msg.toLowerCase().includes('failed to fetch') ||
        msg.toLowerCase().includes('network');
      if (!isNetworkFailure) {
        this.saveScheduleConfig(previousConfig);
      }
      this.setCloudStatus({ state: 'ERROR', error: msg });
      return {
        success: false,
        persisted: false,
        config: isNetworkFailure ? optimisticConfig : previousConfig,
        error: msg,
      };
    }
  }

  /**
   * Update schedule for a single meal and immediately sync to Supabase
   */
  static async updateSchedule(
    mealType: MealType,
    updates: Partial<SingleMealSchedule>,
    adminName: string = 'Super Admin'
  ): Promise<MealScheduleConfig> {
    const res = await this.saveMealControlChange(mealType, updates, adminName);
    return res.config;
  }

  /**
   * Set scanner mode for a meal: SCHEDULED | MANUAL_ON | MANUAL_OFF
   */
  static async setScannerMode(
    mealType: MealType,
    mode: MealScannerMode,
    adminName: string = 'Super Admin'
  ): Promise<MealScheduleConfig> {
    return this.updateSchedule(mealType, { mode }, adminName);
  }

  /**
   * Set custom start and end times for a meal
   */
  static async setTiming(
    mealType: MealType,
    startTime: string,
    endTime: string,
    adminName: string = 'Super Admin'
  ): Promise<MealScheduleConfig> {
    return this.updateSchedule(mealType, { startTime, endTime }, adminName);
  }

  /**
   * Toggle master enabled/disabled state for a meal
   */
  static async toggleEnabled(
    mealType: MealType,
    enabled: boolean,
    adminName: string = 'Super Admin'
  ): Promise<MealScheduleConfig> {
    return this.updateSchedule(mealType, { enabled }, adminName);
  }

  /**
   * Synchronize from Supabase cloud table / RPC into local cache
   */
  static async syncWithSupabase(options?: {
    force?: boolean;
    maxAgeMs?: number;
  }): Promise<MealScheduleConfig> {
    const maxAgeMs = options?.maxAgeMs ?? 0;
    if (
      !options?.force &&
      maxAgeMs > 0 &&
      this.lastSyncedMs > 0 &&
      Date.now() - this.lastSyncedMs < maxAgeMs
    ) {
      return this.getScheduleConfig();
    }

    if (this.inFlightSync) {
      return this.inFlightSync;
    }

    this.inFlightSync = (async () => {
      try {
        let rows: any[] | null = null;
        let syncErrMsg: string | null = null;

        // 1. Prefer authoritative SECURITY DEFINER RPC (includes server sync timestamp)
        const rpcRes = await supabase.rpc('rpc_get_meal_scanner_controls');
        if (!rpcRes.error && rpcRes.data?.success && Array.isArray(rpcRes.data.controls)) {
          rows = rpcRes.data.controls;
        } else {
          // 2. Direct table select fallback
          const tableRes = await supabase.from('meal_scanner_controls').select('*');
          if (!tableRes.error && Array.isArray(tableRes.data)) {
            rows = tableRes.data;
          } else {
            syncErrMsg =
              rpcRes.data?.error ||
              rpcRes.error?.message ||
              tableRes.error?.message ||
              null;
          }
        }

        if (rows && rows.length > 0) {
          const current = this.getScheduleConfig();
          const updatedConfig: MealScheduleConfig = { ...current };

          for (const row of rows) {
            const m = String(row.meal_type || '').toLowerCase() as MealType;
            if (m === 'breakfast' || m === 'lunch' || m === 'dinner') {
              updatedConfig[m] = rowToSingleSchedule(row, current[m]);
            }
          }

          const nowIso = new Date().toISOString();
          updatedConfig.lastUpdated = nowIso;
          this.lastSyncedMs = Date.now();
          this.saveScheduleConfig(updatedConfig, { skipBroadcast: true });
          this.setCloudStatus({
            state: 'LIVE',
            lastSyncedAt: nowIso,
            error: null,
          });
          return updatedConfig;
        }

        if (syncErrMsg) {
          this.setCloudStatus({ state: 'ERROR', error: syncErrMsg });
        }
      } catch (err: any) {
        const msg = err?.message || 'Unable to sync meal controls from Supabase.';
        console.warn('[MealControlService] syncWithSupabase notice:', msg);
        this.setCloudStatus({ state: 'ERROR', error: msg });
      } finally {
        this.inFlightSync = null;
      }

      return this.getScheduleConfig();
    })();

    return this.inFlightSync;
  }

  /**
   * Authoritative server check right before scanning/collecting (combines fresh sync + RPC validation)
   */
  static async verifyMealScannerLive(mealType: MealType): Promise<MealScannerStatus> {
    await this.syncWithSupabase({ force: false, maxAgeMs: 1200 });
    return this.evaluateMealStatus(mealType);
  }

  private static async createOrResetRealtimeChannel(explicitAccessToken?: string): Promise<void> {
    try {
      if (this.realtimeSubscription) {
        supabase.removeChannel(this.realtimeSubscription);
        this.realtimeSubscription = null;
      }

      if (explicitAccessToken) {
        supabase.realtime.setAuth(explicitAccessToken);
      } else {
        try {
          const { data } = await supabase.auth.getSession();
          if (data?.session?.access_token) {
            supabase.realtime.setAuth(data.session.access_token);
          }
        } catch {
          // Ignore in offline unit tests
        }
      }

      if (this.realtimeRefCount <= 0) return;

      this.realtimeSubscription = supabase
        .channel('meal_scanner_controls_channel')
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'meal_scanner_controls' },
          (payload) => {
            const newRow = payload.new as any;
            if (newRow && newRow.meal_type) {
              const m = String(newRow.meal_type).toLowerCase() as MealType;
              if (m === 'breakfast' || m === 'lunch' || m === 'dinner') {
                const current = this.getScheduleConfig();
                const nowIso = new Date().toISOString();
                const updated: MealScheduleConfig = {
                  ...current,
                  [m]: rowToSingleSchedule(newRow, current[m]),
                  lastUpdated: nowIso,
                };
                this.lastSyncedMs = Date.now();
                this.saveScheduleConfig(updated);
                this.setCloudStatus({
                  state: 'LIVE',
                  realtimeConnected: true,
                  lastSyncedAt: nowIso,
                  error: null,
                });
              }
            } else {
              // Full refresh on DELETE or incomplete payload
              void this.syncWithSupabase({ force: true });
            }
          }
        )
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            this.setCloudStatus({
              state: 'LIVE',
              realtimeConnected: true,
              error: null,
            });
            void this.syncWithSupabase({ force: true });
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            this.setCloudStatus({
              state: 'RECONNECTING',
              realtimeConnected: false,
            });
          } else if (status === 'CLOSED') {
            this.setCloudStatus({ realtimeConnected: false });
          }
        });
    } catch (err) {
      console.warn('[MealControlService] Realtime subscription init notice:', err);
      this.setCloudStatus({ realtimeConnected: false });
    }
  }

  /**
   * Ref-counted multi-device Realtime & cross-tab sync initializer
   */
  static initRealtimeSync(): () => void {
    this.realtimeRefCount += 1;

    // Trigger immediate cloud sync on mount
    void this.syncWithSupabase({ force: false, maxAgeMs: 1000 });

    if (this.realtimeRefCount === 1) {
      void this.createOrResetRealtimeChannel();

      // Re-subscribe Realtime & re-sync whenever Supabase auth state changes (e.g. login/refresh)
      try {
        const { data } = supabase.auth.onAuthStateChange((event, session) => {
          if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'SIGNED_OUT') {
            if (this.realtimeRefCount > 0) {
              void this.createOrResetRealtimeChannel(session?.access_token);
              void this.syncWithSupabase({ force: true });
            }
          }
        });
        this.authSubscription = data?.subscription || null;
      } catch {
        // Ignore in headless test runner
      }

      if (typeof window !== 'undefined') {
        // Same-device cross-tab instant sync
        if ('BroadcastChannel' in window) {
          try {
            if (!this.broadcastChannel) {
              this.broadcastChannel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
            }
            this.broadcastChannel.onmessage = (event) => {
              if (event.data?.type === 'SYNC_CONFIG' && event.data?.config) {
                this.saveScheduleConfig(event.data.config, { skipBroadcast: true });
              }
            };
          } catch {
            // Ignore
          }
        }

        // localStorage cross-tab fallback sync
        this.storageHandler = (e: StorageEvent) => {
          if (e.key === STORAGE_KEY && e.newValue) {
            try {
              const parsed = JSON.parse(e.newValue);
              if (parsed.breakfast && parsed.lunch && parsed.dinner) {
                this.cachedConfig = parsed;
                window.dispatchEvent(new CustomEvent(EVENT_MEAL_CONTROL_SYNC, { detail: parsed }));
              }
            } catch {
              // Ignore malformed storage data
            }
          }
        };
        window.addEventListener('storage', this.storageHandler);

        // Mobile screen wake / tab focus / reconnect recovery
        this.visibilityHandler = () => {
          if (document.visibilityState === 'visible') {
            void this.syncWithSupabase({ force: true });
          }
        };
        document.addEventListener('visibilitychange', this.visibilityHandler);

        this.onlineHandler = () => {
          void this.createOrResetRealtimeChannel();
          void this.syncWithSupabase({ force: true });
        };
        window.addEventListener('online', this.onlineHandler);

        // Resilient 15-second background sync fallback if WebSocket drops quietly on mobile
        this.pollTimer = setInterval(() => {
          void this.syncWithSupabase({ force: true });
        }, 15_000);
      }
    }

    let cleaned = false;
    return () => {
      if (cleaned) return;
      cleaned = true;
      this.realtimeRefCount = Math.max(0, this.realtimeRefCount - 1);

      if (this.realtimeRefCount === 0) {
        if (this.realtimeSubscription) {
          supabase.removeChannel(this.realtimeSubscription);
          this.realtimeSubscription = null;
        }
        if (this.authSubscription) {
          this.authSubscription.unsubscribe();
          this.authSubscription = null;
        }
        if (this.pollTimer) {
          clearInterval(this.pollTimer);
          this.pollTimer = null;
        }
        if (typeof window !== 'undefined') {
          if (this.visibilityHandler) {
            document.removeEventListener('visibilitychange', this.visibilityHandler);
            this.visibilityHandler = null;
          }
          if (this.storageHandler) {
            window.removeEventListener('storage', this.storageHandler);
            this.storageHandler = null;
          }
          if (this.onlineHandler) {
            window.removeEventListener('online', this.onlineHandler);
            this.onlineHandler = null;
          }
        }
        if (this.broadcastChannel) {
          this.broadcastChannel.close();
          this.broadcastChannel = null;
        }
      }
    };
  }
}
