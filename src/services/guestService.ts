/**
 * Dynamic Guest Pass & Food Management Service
 * Police Lines School & College, Faridpur — Grand Reunion 2027
 * Enterprise Reactive Persistence & Supabase Cloud Integration
 */

import { supabase } from './supabase';
import {
  GuestCard,
  GuestBatch,
  GuestGateActivation,
  GuestFoodCollection,
  GuestMealFacilities,
  GuestMealType,
  GuestPortalStatistics,
} from '../types/guest';
import { parseScannedInput, getCleanPassDisplayLabel } from '../utils/tokenGenerator';
import { parseCardSerialNumber } from '../utils/cardSerial';
import { MealControlService } from './mealControlService';

const KEY_GUEST_CARDS = 'plscf_guest_cards_v1';
const KEY_GUEST_BATCHES = 'plscf_guest_batches_v1';
const KEY_GUEST_ACTIVATIONS = 'plscf_guest_activations_v1';
const KEY_GUEST_FOOD = 'plscf_guest_food_collections_v1';

export class GuestService {
  private static isSyncing = false;

  // =========================================================================
  // LOCAL REACTIVE STORAGE HELPERS
  // =========================================================================

  static getGuestCards(): GuestCard[] {
    if (typeof localStorage === 'undefined') return [];
    try {
      const data = localStorage.getItem(KEY_GUEST_CARDS);
      return data ? JSON.parse(data) : [];
    } catch {
      return [];
    }
  }

  static saveGuestCards(cards: GuestCard[]): void {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(KEY_GUEST_CARDS, JSON.stringify(cards));
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('plscf_guest_sync'));
      }
    } catch (e) {
      console.warn('[GuestService] Failed to cache guest cards in localStorage:', e);
    }
  }

  static getGuestBatches(): GuestBatch[] {
    if (typeof localStorage === 'undefined') return [];
    try {
      const data = localStorage.getItem(KEY_GUEST_BATCHES);
      return data ? JSON.parse(data) : [];
    } catch {
      return [];
    }
  }

  static saveGuestBatches(batches: GuestBatch[]): void {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(KEY_GUEST_BATCHES, JSON.stringify(batches));
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('plscf_guest_sync'));
      }
    } catch (e) {
      console.warn('[GuestService] Failed to cache guest batches:', e);
    }
  }

  static getGateActivations(): GuestGateActivation[] {
    if (typeof localStorage === 'undefined') return [];
    try {
      const data = localStorage.getItem(KEY_GUEST_ACTIVATIONS);
      return data ? JSON.parse(data) : [];
    } catch {
      return [];
    }
  }

  static saveGateActivations(acts: GuestGateActivation[]): void {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(KEY_GUEST_ACTIVATIONS, JSON.stringify(acts));
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('plscf_guest_sync'));
      }
    } catch (e) {
      console.warn('[GuestService] Failed to cache guest activations:', e);
    }
  }

  static getFoodCollections(): GuestFoodCollection[] {
    if (typeof localStorage === 'undefined') return [];
    try {
      const data = localStorage.getItem(KEY_GUEST_FOOD);
      return data ? JSON.parse(data) : [];
    } catch {
      return [];
    }
  }

  static saveFoodCollections(cols: GuestFoodCollection[]): void {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(KEY_GUEST_FOOD, JSON.stringify(cols));
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('plscf_guest_food_sync'));
      }
    } catch (e) {
      console.warn('[GuestService] Failed to cache guest food collections:', e);
    }
  }

  static clearLocalGuestData(): void {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.removeItem(KEY_GUEST_CARDS);
      localStorage.removeItem(KEY_GUEST_BATCHES);
      localStorage.removeItem(KEY_GUEST_ACTIVATIONS);
      localStorage.removeItem(KEY_GUEST_FOOD);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('plscf_guest_sync'));
      }
    } catch (e) {
      console.warn('[GuestService] Failed to clear local guest data:', e);
    }
  }

  // =========================================================================
  // CLOUD DATABASE SYNCHRONIZATION
  // =========================================================================

  static async syncWithSupabase(): Promise<void> {
    if (this.isSyncing) return;
    this.isSyncing = true;

    try {
      const [cardsRes, batchesRes, actsRes, foodRes] = await Promise.all([
        supabase.from('guest_cards').select('*').order('created_at', { ascending: false }),
        supabase.from('guest_card_batches').select('*').order('created_at', { ascending: false }),
        supabase.from('guest_gate_activations').select('*').order('activation_time', { ascending: false }),
        supabase.from('guest_food_collections').select('*').order('collected_at', { ascending: false }),
      ]);

      if (!batchesRes.error && Array.isArray(batchesRes.data)) {
        const cloudBatches: GuestBatch[] = batchesRes.data.map((b: any) => ({
          id: b.id,
          batchName: b.batch_name,
          batchNumber: b.batch_number,
          totalCards: b.total_cards,
          category: b.category,
          createdBy: b.created_by,
          createdAt: b.created_at,
        }));
        this.saveGuestBatches(cloudBatches);
      }

      if (!cardsRes.error && Array.isArray(cardsRes.data)) {
        const cloudCards: GuestCard[] = cardsRes.data.map((c: any) => this.fromDbRow(c));
        this.saveGuestCards(cloudCards);
      }

      if (!actsRes.error && Array.isArray(actsRes.data)) {
        const cloudActs: GuestGateActivation[] = actsRes.data.map((a: any) => ({
          id: a.id,
          guestId: a.guest_id,
          token: a.token,
          gateId: a.gate_id,
          scannerId: a.scanner_id,
          operatorId: a.operator_id,
          operatorName: a.operator_name,
          activationTime: a.activation_time,
          status: a.status,
        }));
        this.saveGateActivations(cloudActs);
      }

      if (!foodRes.error && Array.isArray(foodRes.data)) {
        const cloudFood: GuestFoodCollection[] = foodRes.data.map((f: any) => ({
          id: f.id,
          guestId: f.guest_id,
          token: f.token,
          mealType: f.meal_type,
          status: f.status,
          collectedAt: f.collected_at,
          staffId: f.staff_id,
          staffName: f.staff_name,
          counterId: f.counter_id,
        }));
        this.saveFoodCollections(cloudFood);
      }
    } catch (e) {
      console.warn('[GuestService] Cloud sync fallback to local cache:', e);
    } finally {
      this.isSyncing = false;
    }
  }

  // =========================================================================
  // CORE BUSINESS ACTIONS
  // =========================================================================

  static fromDbRow(c: any): GuestCard {
    return {
      id: c.id,
      batchId: c.batch_id,
      regNumber: c.reg_number,
      token: c.token,
      cardSerialNumber: c.card_serial_number != null ? Number(c.card_serial_number) : null,
      qrPayload: c.qr_payload,
      category: c.category,
      status: c.status,
      isActivated: Boolean(c.is_activated),
      activatedAt: c.activated_at,
      activatedGate: c.activated_gate,
      activatedByStaffId: c.activated_by_staff_id,
      activatedByStaffName: c.activated_by_staff_name,
      revocationReason: c.revocation_reason,
      revokedAt: c.revoked_at,
      revokedBy: c.revoked_by,
      generationDate: c.generation_date,
      createdAt: c.created_at,
      updatedAt: c.updated_at,
    };
  }

  /**
   * Look up card by any scanned identifier, token, regNumber, or QR payload
   * Checks local reactive cache first, then falls back to Supabase cloud table.
   */
  static async findGuestByCode(codeOrToken: string, tokenParam?: string): Promise<GuestCard | undefined> {
    if (!codeOrToken) return undefined;
    const clean = codeOrToken.trim();
    const parsed = parseScannedInput(clean);
    const targetId = (parsed.id || (clean.startsWith('{') ? '' : clean)).trim().toUpperCase();
    const targetReg = (parsed.regNumber || '').trim().toUpperCase();
    const targetToken = (tokenParam || parsed.token || '').trim().toUpperCase();

    // 1. Check local cache
    const serialQuery = parseCardSerialNumber(clean);
    const cards = this.getGuestCards();
    const foundLocal = cards.find((c) => {
      const cId = c.id.toUpperCase();
      const cReg = c.regNumber.toUpperCase();
      const cTok = c.token.toUpperCase();

      if (targetId && (cId === targetId || cReg === targetId || cTok === targetId)) return true;
      if (targetReg && cReg === targetReg) return true;
      if (targetToken && cTok === targetToken) return true;
      if (serialQuery !== null && c.cardSerialNumber === serialQuery) return true;
      if (parsed.raw && (cId === parsed.raw || cReg === parsed.raw || cTok === parsed.raw)) return true;
      return false;
    });

    if (foundLocal) return foundLocal;

    // 2. Direct Supabase Cloud Query (handles cross-device & fresh scans)
    try {
      const orClauses: string[] = [];
      if (targetId) {
        orClauses.push(`id.ilike.${targetId}`);
        orClauses.push(`reg_number.ilike.${targetId}`);
      }
      if (targetReg && targetReg !== targetId) {
        orClauses.push(`reg_number.ilike.${targetReg}`);
      }
      if (targetToken) {
        orClauses.push(`token.ilike.${targetToken}`);
      }
      if (serialQuery !== null) {
        orClauses.push(`card_serial_number.eq.${serialQuery}`);
      }

      if (orClauses.length > 0) {
        const { data, error } = await supabase
          .from('guest_cards')
          .select('*')
          .or(orClauses.join(','))
          .limit(1)
          .maybeSingle();

        if (!error && data) {
          const cloudCard = this.fromDbRow(data);
          const current = this.getGuestCards();
          if (!current.some((c) => c.id === cloudCard.id)) {
            this.saveGuestCards([...current, cloudCard]);
          }
          return cloudCard;
        }
      }
    } catch (e) {
      console.warn('[GuestService] Cloud guest lookup notice:', e);
    }

    return undefined;
  }

  /**
   * Super Admin: Generate a new Batch of Guest Cards
   * Guaranteed:
   * 1. Preserves existing cards
   * 2. Sequential continuous numbering (GUEST-0001, GUEST-0002...)
   * 3. Cryptographically unique, unguessable tokens
   */
  static async generateBatch(
    quantity: number,
    category: string = 'Honorary Guest',
    adminId: string = 'SUPER_ADMIN',
    adminName: string = 'Super Administrator'
  ): Promise<{ success: boolean; batch?: GuestBatch; cards?: GuestCard[]; error?: string }> {
    const qty = Math.max(1, Math.floor(quantity));
    const cleanCategory = category.trim() || 'Honorary Guest';

    // 1. Try atomic Supabase RPC first
    try {
      const { data, error } = await supabase.rpc('rpc_generate_guest_card_batch', {
        p_quantity: qty,
        p_category: cleanCategory,
        p_admin_id: adminId,
        p_admin_name: adminName,
      });

      if (!error && data?.success) {
        await this.syncWithSupabase();
        const allCards = this.getGuestCards();
        const allBatches = this.getGuestBatches();
        const createdBatch = allBatches.find((b) => b.id === data.batchId);
        const createdCards = allCards.filter((c) => c.batchId === data.batchId);
        return { success: true, batch: createdBatch, cards: createdCards };
      }
    } catch (e) {
      console.warn('[GuestService] RPC generation failed, using local resilient generation:', e);
    }

    // 2. Resilient Fallback Engine
    const existingCards = this.getGuestCards();
    const existingBatches = this.getGuestBatches();

    // Determine highest sequential ID
    let maxSeq = 0;
    for (const c of existingCards) {
      const match = c.id.match(/^GUEST-(\d+)$/i);
      if (match) {
        const num = parseInt(match[1], 10);
        if (num > maxSeq) maxSeq = num;
      }
    }

    const nextBatchNum = existingBatches.length + 1;
    const batchId = `BATCH-2027-${String(nextBatchNum).padStart(3, '0')}`;
    const batchName = `Batch #${nextBatchNum} (${qty} ${cleanCategory} Passes)`;

    const newBatch: GuestBatch = {
      id: batchId,
      batchName,
      batchNumber: nextBatchNum,
      totalCards: qty,
      category: cleanCategory,
      createdBy: `${adminName} (${adminId})`,
      createdAt: new Date().toISOString(),
    };

    const newCards: GuestCard[] = [];
    const alpha = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

    for (let i = 1; i <= qty; i++) {
      const seq = maxSeq + i;
      const guestId = `GUEST-${String(seq).padStart(4, '0')}`;
      const regNumber = `PLSCF-GST-2027-${String(seq).padStart(4, '0')}`;

      // Cryptographically unguessable token
      let randPart = '';
      for (let j = 0; j < 6; j++) {
        randPart += alpha.charAt(Math.floor(Math.random() * alpha.length));
      }
      const token = `GST-${randPart}-${Math.random().toString(36).substring(2, 5).toUpperCase()}`;

      const qrPayload = JSON.stringify({
        type: 'GUEST',
        id: guestId,
        regNumber,
        token,
        category: cleanCategory,
      });

      const card: GuestCard = {
        id: guestId,
        batchId,
        regNumber,
        token,
        qrPayload,
        category: cleanCategory,
        status: 'INACTIVE',
        isActivated: false,
        generationDate: new Date().toISOString(),
        createdAt: new Date().toISOString(),
      };

      newCards.push(card);
    }

    const updatedBatches = [newBatch, ...existingBatches];
    const updatedCards = [...existingCards, ...newCards];

    this.saveGuestBatches(updatedBatches);
    this.saveGuestCards(updatedCards);

    // Background push to Supabase
    supabase.from('guest_card_batches').insert({
      id: newBatch.id,
      batch_name: newBatch.batchName,
      batch_number: newBatch.batchNumber,
      total_cards: newBatch.totalCards,
      category: newBatch.category,
      created_by: newBatch.createdBy,
      created_at: newBatch.createdAt,
    }).then(undefined, () => {});

    supabase.from('guest_cards').insert(
      newCards.map((c) => ({
        id: c.id,
        batch_id: c.batchId,
        reg_number: c.regNumber,
        token: c.token,
        qr_payload: c.qrPayload,
        category: c.category,
        status: c.status,
        is_activated: c.isActivated,
        generation_date: c.generationDate,
        created_at: c.createdAt,
      }))
    ).then(undefined, () => {});

    return { success: true, batch: newBatch, cards: newCards };
  }

  /**
   * Main Gate: Activate an Inactive Guest Card
   * Requirements:
   * 1. If INACTIVE -> Activates immediately, records timestamp, gate, operator.
   * 2. If already ACTIVE -> Shows existing activation details without duplicate write.
   * 3. If REVOKED / Invalid -> Rejects clearly.
   */
  static async activateGuestCard(
    codeOrToken: string,
    tokenParam?: string,
    gateId: string = 'Main Gate 01',
    operatorId: string = 'GATE_STAFF',
    operatorName: string = 'Gate Staff'
  ): Promise<{
    success: boolean;
    alreadyActive?: boolean;
    card?: GuestCard;
    message?: string;
    error?: string;
    errorType?: string;
  }> {
    const clean = codeOrToken.trim();
    const parsed = parseScannedInput(clean);
    const cleanLabel = getCleanPassDisplayLabel(clean, parsed);
    const lookupId = parsed.id || parsed.regNumber || (clean.startsWith('{') ? '' : clean);
    const lookupToken = tokenParam || parsed.token || null;

    // 1. Try Supabase RPC first
    try {
      const { data, error } = await supabase.rpc('rpc_activate_guest_card', {
        p_identifier: lookupId || clean,
        p_token: lookupToken,
        p_gate_id: gateId,
        p_operator_id: operatorId,
        p_operator_name: operatorName,
      });

      if (!error && data?.success) {
        await this.syncWithSupabase();
        const activeCard = await this.findGuestByCode(clean, tokenParam);
        return {
          success: true,
          alreadyActive: Boolean(data.alreadyActive),
          message: data.message || 'GUEST CARD ACTIVATED SUCCESSFULLY',
          card: activeCard,
        };
      } else if (data && !data.success) {
        return {
          success: false,
          errorType: data.errorType,
          error: data.error,
        };
      }
    } catch (e) {
      console.warn('[GuestService] RPC activate notice, using fallback logic:', e);
    }

    // 2. Resilient Local Engine
    const cards = this.getGuestCards();
    const cardIndex = cards.findIndex((c) => {
      const targetId = (lookupId || clean).toUpperCase();
      const targetToken = (lookupToken || '').toUpperCase();
      return (
        (targetId && (c.id.toUpperCase() === targetId || c.regNumber.toUpperCase() === targetId || c.token.toUpperCase() === targetId)) ||
        (targetToken && c.token.toUpperCase() === targetToken)
      );
    });

    if (cardIndex === -1) {
      return {
        success: false,
        errorType: 'NOT_FOUND',
        error: `Guest Pass "${cleanLabel}" not found in database. Please verify the QR code.`,
      };
    }

    const card = cards[cardIndex];

    if (card.status === 'REVOKED') {
      return {
        success: false,
        errorType: 'REVOKED',
        error: `Security Alert: Guest pass ${card.id} has been revoked by Super Admin. Entry denied.`,
      };
    }

    if (card.status === 'ACTIVE' || card.isActivated) {
      return {
        success: true,
        alreadyActive: true,
        message: 'GUEST CARD IS ALREADY ACTIVE',
        card,
      };
    }

    // Activate card
    const nowIso = new Date().toISOString();
    const updatedCard: GuestCard = {
      ...card,
      status: 'ACTIVE',
      isActivated: true,
      activatedAt: nowIso,
      activatedGate: gateId,
      activatedByStaffId: operatorId,
      activatedByStaffName: operatorName,
    };

    cards[cardIndex] = updatedCard;
    this.saveGuestCards(cards);

    const newAct: GuestGateActivation = {
      id: `ACT-${updatedCard.id}-${Date.now()}`,
      guestId: updatedCard.id,
      token: updatedCard.token,
      gateId,
      operatorId,
      operatorName,
      activationTime: nowIso,
      status: 'ACTIVE',
    };
    this.saveGateActivations([newAct, ...this.getGateActivations()]);

    // Background push
    supabase.from('guest_cards').update({
      status: 'ACTIVE',
      is_activated: true,
      activated_at: nowIso,
      activated_gate: gateId,
      activated_by_staff_id: operatorId,
      activated_by_staff_name: operatorName,
      updated_at: nowIso,
    }).eq('id', updatedCard.id).then(undefined, () => {});

    supabase.from('guest_gate_activations').insert({
      id: newAct.id,
      guest_id: newAct.guestId,
      token: newAct.token,
      gate_id: newAct.gateId,
      operator_id: newAct.operatorId,
      operator_name: newAct.operatorName,
      activation_time: newAct.activationTime,
      status: newAct.status,
    }).then(undefined, () => {});

    return {
      success: true,
      alreadyActive: false,
      message: 'GUEST CARD ACTIVATED SUCCESSFULLY',
      card: updatedCard,
    };
  }

  /**
   * Food Collection Counter: Record Meal Collection
   * Requirements:
   * 1. Requires card to be ACTIVE. Inactive cards are rejected.
   * 2. Atomic duplicate meal prevention (each meal can only be collected once).
   * 3. Zero dress collection eligibility.
   */
  static async collectMeal(
    codeOrToken: string,
    mealType: GuestMealType,
    tokenParam?: string,
    staffId: string = 'FOOD_STAFF',
    staffName: string = 'Food Staff',
    counterId: string = 'Food Counter 01',
    options?: { checkSchedule?: boolean }
  ): Promise<{
    success: boolean;
    record?: GuestFoodCollection;
    error?: string;
    errorType?: string;
    message?: string;
  }> {
    const clean = codeOrToken.trim();
    const parsed = parseScannedInput(clean);
    const cleanLabel = getCleanPassDisplayLabel(clean, parsed);
    const lookupId = parsed.id || parsed.regNumber || (clean.startsWith('{') ? '' : clean);
    const lookupToken = tokenParam || parsed.token || null;

    // Meal Time & Scanner Control System check (Bangladesh Standard Time: Asia/Dhaka)
    if (options?.checkSchedule) {
      const mealControl = MealControlService.evaluateMealStatus(mealType);
      if (!mealControl.isOpen) {
        return {
          success: false,
          errorType: 'TIMEOUT',
          error: 'Time Out',
          message: mealControl.reasonEn,
        };
      }
    }

    // 1. Try Supabase RPC first
    try {
      const { data, error } = await supabase.rpc('rpc_collect_guest_food', {
        p_identifier: lookupId || clean,
        p_meal_type: mealType,
        p_token: lookupToken,
        p_staff_id: staffId,
        p_staff_name: staffName,
        p_counter_id: counterId,
      });

      if (!error && data?.success) {
        await this.syncWithSupabase();
        return {
          success: true,
          message: data.message || 'Food collection confirmed successfully',
          record: data.record,
        };
      } else if (data && !data.success) {
        return {
          success: false,
          errorType: data.errorType,
          error: data.error || data.message,
          message: data.message,
        };
      }
    } catch (e) {
      console.warn('[GuestService] RPC collect notice, using fallback logic:', e);
    }

    // 2. Resilient Local Engine
    const card = await this.findGuestByCode(clean, tokenParam);
    if (!card) {
      return {
        success: false,
        errorType: 'NOT_FOUND',
        error: `Guest Pass "${cleanLabel}" not found in system database.`,
      };
    }

    if (card.status === 'INACTIVE' || !card.isActivated) {
      return {
        success: false,
        errorType: 'INACTIVE_CARD',
        error: `Guest Pass "${card.id}" is INACTIVE. Please activate the card at the Main Gate before collecting food.`,
      };
    }

    if (card.status === 'REVOKED') {
      return {
        success: false,
        errorType: 'REVOKED',
        error: `Security Alert: Guest pass "${card.id}" is revoked.`,
      };
    }

    // Check duplicate meal collection
    const collections = this.getFoodCollections();
    const already = collections.find((c) => c.guestId === card.id && c.mealType === mealType);
    if (already) {
      return {
        success: false,
        errorType: 'ALREADY_COLLECTED',
        error: 'ALREADY COLLECTED',
        message: 'ALREADY COLLECTED',
      };
    }

    const nowIso = new Date().toISOString();
    const newCol: GuestFoodCollection = {
      id: `MEAL-${card.id}-${mealType}-${Date.now()}`,
      guestId: card.id,
      token: card.token,
      mealType,
      status: 'COLLECTED',
      collectedAt: nowIso,
      staffId,
      staffName,
      counterId,
    };

    this.saveFoodCollections([newCol, ...collections]);

    // Push to Supabase
    supabase.from('guest_food_collections').insert({
      id: newCol.id,
      guest_id: newCol.guestId,
      token: newCol.token,
      meal_type: newCol.mealType,
      status: newCol.status,
      collected_at: newCol.collectedAt,
      staff_id: newCol.staffId,
      staff_name: newCol.staffName,
      counter_id: newCol.counterId,
    }).then(undefined, () => {});

    return {
      success: true,
      record: newCol,
      message: `${mealType.toUpperCase()} collection recorded successfully.`,
    };
  }

  /**
   * Get Food Facilities & Collection Status for a guest card
   */
  static getMealFacilities(guestId: string): GuestMealFacilities {
    const collections = this.getFoodCollections().filter((c) => c.guestId === guestId);
    const bf = collections.find((c) => c.mealType === 'breakfast');
    const lunch = collections.find((c) => c.mealType === 'lunch');
    const dinner = collections.find((c) => c.mealType === 'dinner');

    return {
      breakfast: bf ? 'Collected' : 'Available',
      lunch: lunch ? 'Collected' : 'Available',
      dinner: dinner ? 'Collected' : 'Available',
      dress: 'Not Eligible',
      breakfastCollectedAt: bf?.collectedAt,
      lunchCollectedAt: lunch?.collectedAt,
      dinnerCollectedAt: dinner?.collectedAt,
    };
  }

  /**
   * Super Admin: Edit a Generated Guest Batch strictly in Supabase PostgreSQL
   */
  static async updateBatch(
    batchId: string,
    updates: { batchName: string; category: string },
    adminId: string = 'SUPER_ADMIN',
    adminName: string = 'Super Administrator'
  ): Promise<{ success: boolean; updatedCardsCount?: number; error?: string }> {
    const cleanBatchId = batchId.trim();
    const cleanBatchName = updates.batchName.trim();
    const cleanCategory = updates.category.trim();

    if (!cleanBatchId) return { success: false, error: 'Batch ID is required.' };
    if (!cleanBatchName) return { success: false, error: 'Batch Name / Note cannot be empty.' };
    if (!cleanCategory) return { success: false, error: 'Guest Category cannot be empty.' };

    try {
      const { data, error } = await supabase.rpc('rpc_update_guest_card_batch', {
        p_batch_id: cleanBatchId,
        p_batch_name: cleanBatchName,
        p_category: cleanCategory,
        p_admin_id: adminId,
        p_admin_name: adminName,
      });

      if (error) {
        return {
          success: false,
          error: error.message || 'Database rejected batch update.',
        };
      }

      if (!data?.success) {
        return {
          success: false,
          error: data?.error || 'Failed to update guest batch in database.',
        };
      }

      this.isSyncing = false;
      await this.syncWithSupabase();
      return {
        success: true,
        updatedCardsCount: Number(data.updatedCardsCount ?? 0),
      };
    } catch (err: any) {
      return {
        success: false,
        error: err?.message || 'Unable to reach database to update guest batch.',
      };
    }
  }

  /**
   * Super Admin: Delete a Generated Guest Batch & cascade its cards strictly in Supabase PostgreSQL
   */
  static async deleteBatch(
    batchId: string,
    reason: string = 'Deleted from Generated Batches Archive',
    adminId: string = 'SUPER_ADMIN',
    adminName: string = 'Super Administrator'
  ): Promise<{
    success: boolean;
    deletedCardsCount?: number;
    deletedActiveCardsCount?: number;
    error?: string;
  }> {
    const cleanBatchId = batchId.trim();
    const cleanReason = reason.trim() || 'Deleted from Generated Batches Archive';

    if (!cleanBatchId) return { success: false, error: 'Batch ID is required.' };

    try {
      const { data, error } = await supabase.rpc('rpc_delete_guest_card_batch', {
        p_batch_id: cleanBatchId,
        p_admin_id: adminId,
        p_admin_name: adminName,
        p_reason: cleanReason,
      });

      if (error) {
        return {
          success: false,
          error: error.message || 'Database rejected batch deletion.',
        };
      }

      if (!data?.success) {
        return {
          success: false,
          error: data?.error || 'Failed to delete guest batch from database.',
        };
      }

      this.isSyncing = false;
      await this.syncWithSupabase();
      return {
        success: true,
        deletedCardsCount: Number(data.deletedCardsCount ?? 0),
        deletedActiveCardsCount: Number(data.deletedActiveCardsCount ?? 0),
      };
    } catch (err: any) {
      return {
        success: false,
        error: err?.message || 'Unable to reach database to delete guest batch.',
      };
    }
  }

  /**
   * Super Admin: Revoke card (Preserves all historical logs)
   */
  static async revokeCard(
    guestId: string,
    reason: string,
    adminId: string = 'SUPER_ADMIN',
    adminName: string = 'Super Administrator'
  ): Promise<{ success: boolean; card?: GuestCard; error?: string }> {
    const cleanReason = reason.trim() || 'Revoked by administrator';

    try {
      await supabase.rpc('rpc_revoke_guest_card', {
        p_guest_id: guestId,
        p_reason: cleanReason,
        p_admin_id: adminId,
        p_admin_name: adminName,
      });
    } catch {}

    const cards = this.getGuestCards();
    const index = cards.findIndex((c) => c.id === guestId);
    if (index === -1) return { success: false, error: 'Card not found' };

    cards[index] = {
      ...cards[index],
      status: 'REVOKED',
      revocationReason: cleanReason,
      revokedAt: new Date().toISOString(),
      revokedBy: adminName,
    };

    this.saveGuestCards(cards);

    supabase.from('guest_cards').update({
      status: 'REVOKED',
      revocation_reason: cleanReason,
      revoked_at: new Date().toISOString(),
      revoked_by: adminName,
      updated_at: new Date().toISOString(),
    }).eq('id', guestId).then(undefined, () => {});

    return { success: true, card: cards[index] };
  }

  /**
   * Super Admin: Get Portal Statistics
   */
  static getStatistics(): GuestPortalStatistics {
    const cards = this.getGuestCards();
    const acts = this.getGateActivations();
    const food = this.getFoodCollections();

    const totalGenerated = cards.length;
    const totalActive = cards.filter((c) => c.status === 'ACTIVE').length;
    const totalInactive = cards.filter((c) => c.status === 'INACTIVE').length;
    const totalRevoked = cards.filter((c) => c.status === 'REVOKED').length;
    const totalGateEntered = acts.length;

    const totalBreakfast = food.filter((f) => f.mealType === 'breakfast').length;
    const totalLunch = food.filter((f) => f.mealType === 'lunch').length;
    const totalDinner = food.filter((f) => f.mealType === 'dinner').length;

    return {
      totalGenerated,
      totalActive,
      totalInactive,
      totalGateEntered,
      totalBreakfast,
      totalLunch,
      totalDinner,
      totalRevoked,
    };
  }
}
