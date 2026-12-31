export type FinanceOperatingMode = 'AUTO_SYNC' | 'MANUAL_ADJUSTMENT' | 'HYBRID';

export type FinanceExpenseStatus =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'PENDING_VERIFICATION'
  | 'VERIFIED'
  | 'APPROVED'
  | 'REJECTED'
  | 'VOIDED'
  | 'DELETED';

export type FinancePaymentSource = 'BANK' | 'CASH' | 'PERSONAL_ADVANCE';

export type FinancePaymentMethod =
  | 'BANK_TRANSFER'
  | 'CASH'
  | 'PERSONAL_ADVANCE'
  | 'BKASH'
  | 'NAGAD'
  | 'ROCKET'
  | 'CARD'
  | 'CHEQUE'
  | 'OTHER';

export type FinanceDocumentType =
  | 'SHOP_RECEIPT'
  | 'CASH_MEMO'
  | 'OFFICIAL_INVOICE'
  | 'BANK_DEPOSIT_SLIP'
  | 'BANK_TRANSFER_SCREENSHOT'
  | 'BKASH_SCREENSHOT'
  | 'NAGAD_SCREENSHOT'
  | 'HANDWRITTEN_VOUCHER'
  | 'PURCHASE_PHOTOGRAPH'
  | 'DELIVERY_NOTE'
  | 'PDF_DOCUMENT'
  | 'OTHER_EVIDENCE';

export type FinanceDocumentPublicVisibility =
  | 'ADMIN_ONLY'
  | 'PUBLIC'
  | 'APPROVED_PUBLIC_PREVIEW';

export type FinanceHomepagePosition =
  | 'REPLACE_FINANCIALS_SLOT'
  | 'AFTER_HERO'
  | 'BEFORE_REGISTRATION'
  | 'AFTER_REGISTRATION'
  | 'BEFORE_DONATION'
  | 'AFTER_DONATION'
  | 'BEFORE_GALLERY'
  | 'AFTER_GALLERY'
  | 'BEFORE_FOOTER';

export type FinanceLayoutWidth = 'FULL_WIDTH' | 'TWO_COLUMNS' | 'THREE_COLUMNS';
export type FinanceLayoutAlignment = 'LEFT' | 'CENTER' | 'RIGHT';
export type FinanceLayoutDensity = 'COMPACT' | 'EXPANDED';

export interface FinanceSubcategory {
  id: string;
  categoryId: string;
  slug: string;
  nameEn: string;
  nameBn: string;
  sortOrder: number;
  status: 'ACTIVE' | 'INACTIVE' | 'ARCHIVED';
  homepageVisible: boolean;
  dbSpent: number;
  expenseCount: number;
}

export interface FinanceCategory {
  id: string;
  slug: string;
  nameEn: string;
  nameBn: string;
  icon: string;
  color: string;
  budgetAllocated: number;
  sortOrder: number;
  status: 'ACTIVE' | 'INACTIVE' | 'ARCHIVED';
  homepageVisible: boolean;
  dbSpent: number;
  adjAdd: number;
  adjDed: number;
  expenseCount: number;
  subcategories: FinanceSubcategory[];
}

export interface FinanceExpenseRecord {
  id: string;
  expense_code: string;
  category_id: string;
  subcategory_id?: string | null;
  category_name_en?: string;
  category_name_bn?: string;
  category_color?: string;
  subcategory_name_en?: string | null;
  subcategory_name_bn?: string | null;
  title: string;
  title_bn?: string | null;
  description: string;
  description_bn?: string | null;
  amount: number;
  expense_date: string;
  expense_time: string;
  responsible_name: string;
  responsible_mobile: string;
  committee_team?: string | null;
  role_responsibility?: string | null;
  purchased_item: string;
  purchased_for: string;
  purchased_where: string;
  vendor_name: string;
  location: string;
  payment_source: FinancePaymentSource;
  payment_method: FinancePaymentMethod;
  transaction_reference?: string | null;
  payment_date: string;
  additional_notes?: string | null;
  receipt_missing: boolean;
  missing_receipt_reason?: string | null;
  alternative_evidence?: string | null;
  verification_notes?: string | null;
  status: FinanceExpenseStatus;
  public_visibility: boolean;
  show_responsible_person: boolean;
  show_vendor: boolean;
  duplicate_warning_acknowledged: boolean;
  duplicate_review_note?: string | null;
  duplicate_of_expense_id?: string | null;
  verified_by_name?: string | null;
  verified_at?: string | null;
  approved_by_name?: string | null;
  approved_at?: string | null;
  created_by_name: string;
  created_at: string;
  updated_at: string;
  doc_count?: number;
  reimbursed_amount?: number;
}

export interface FinanceExpenseDocument {
  id: string;
  document_code: string;
  expense_id: string;
  document_type: FinanceDocumentType;
  original_filename: string;
  receipt_number?: string | null;
  bucket_name: string;
  storage_path: string;
  thumbnail_path?: string | null;
  file_size_bytes: number;
  mime_type: string;
  file_format: string;
  verification_status: 'PENDING' | 'VERIFIED' | 'REJECTED' | 'REPLACED';
  public_visibility: FinanceDocumentPublicVisibility;
  is_current: boolean;
  replaced_by_document_id?: string | null;
  notes?: string | null;
  uploaded_by_name: string;
  uploaded_at: string;
}

export interface FinanceBankSettlement {
  id: string;
  settlement_code: string;
  settlement_date: string;
  amount: number;
  bank_reference: string;
  transaction_reference?: string | null;
  bank_account_label?: string | null;
  statement_bucket?: string | null;
  statement_storage_path?: string | null;
  statement_filename?: string | null;
  description: string;
  status: 'VERIFIED' | 'VOIDED';
  created_by_name: string;
  created_at: string;
}

export type FinanceHandCashCollectionType =
  | 'CASH_REGISTRATION'
  | 'CASH_DONATION'
  | 'CASH_REG_AND_DONATION';

export interface FinanceHandCashCollection {
  id: string;
  receipt_code: string;
  collection_type: FinanceHandCashCollectionType;
  payer_name: string;
  mobile_number: string;
  email?: string | null;
  batch_name?: string | null;
  registration_id?: string | null;
  linked_existing_registration: boolean;
  marked_registration_paid: boolean;
  registration_amount: number;
  donation_amount: number;
  total_amount: number;
  gateway_charge: number;
  donation_id?: string | null;
  cash_transaction_id?: string | null;
  purpose?: string | null;
  collection_date: string;
  notes?: string | null;
  is_anonymous: boolean;
  status: 'VERIFIED' | 'VOIDED';
  void_reason?: string | null;
  voided_by?: string | null;
  voided_at?: string | null;
  created_by_name: string;
  created_at: string;
}

export type FinanceUnifiedDonorCategory =
  | 'REGISTERED_DONOR'
  | 'STANDALONE_DONOR'
  | 'REGISTERED_NO_DONATION';

export interface FinanceDonorHistoryTx {
  id: string;
  amount: number;
  channel: string;
  payment_method: string;
  donation_date: string;
  registration_id?: string | null;
  is_anonymous?: boolean;
  source_table?: string;
}

export interface FinanceHandCashSearchRegItem {
  result_key?: string;
  donor_category?: FinanceUnifiedDonorCategory;
  id: string | null;
  registration_id?: string | null;
  full_name: string;
  mobile_number: string;
  normalized_mobile?: string | null;
  email?: string | null;
  batch_name?: string | null;
  category?: string | null;
  registration_fee: number;
  parent_fee: number;
  donation_amount: number;
  total_paid: number;
  payment_status: string;
  payment_method?: string | null;
  gateway_provider?: string | null;
  existing_donation_total?: number;
  donation_count?: number;
  previous_payment_methods?: string[];
  raw_payment_methods?: string[];
  last_donation_date?: string | null;
  has_anonymous_history?: boolean;
  all_anonymous?: boolean;
  recent_donations?: FinanceDonorHistoryTx[];
  suggested_registration?: {
    id: string;
    full_name: string;
    batch_name?: string | null;
    payment_status: string;
  } | null;
}

export interface FinanceHandCashPreview {
  success: boolean;
  collectionType: FinanceHandCashCollectionType;
  gatewayCharge: number;
  totalCashInflow: number;
  before: {
    availableCashBalance: number;
    availableBankBalance: number;
    totalRegistrationCollection: number;
    totalDonationCollection: number;
    pendingGatewaySettlement: number;
  };
  after: {
    availableCashBalance: number;
    availableBankBalance: number;
    totalRegistrationCollection: number;
    totalDonationCollection: number;
    pendingGatewaySettlement: number;
  };
  registrationPreview?: {
    id: string;
    fullName: string;
    currentStatus: string;
    requiredFee: number;
    currentPaid: number;
    projectedPaid: number;
    willMarkPaid: boolean;
    projectedStatus: string;
  } | null;
  donorAggregationPreview?: {
    currentDonationTotal: number;
    currentDonationCount: number;
    projectedDonationTotal: number;
    projectedDonationCount: number;
  } | null;
}

export interface FinanceCashTransaction {
  id: string;
  cash_code: string;
  transaction_type:
    | 'OPENING_BALANCE'
    | 'CASH_RECEIVED'
    | 'CASH_EXPENSE'
    | 'CASH_ADJUSTMENT_ADD'
    | 'CASH_ADJUSTMENT_DEDUCT'
    | 'CASH_REIMBURSEMENT'
    | 'CASH_TO_BANK'
    | 'BANK_TO_CASH';
  amount: number;
  transaction_date: string;
  linked_expense_id?: string | null;
  linked_reimbursement_id?: string | null;
  hand_cash_collection_id?: string | null;
  reference_no?: string | null;
  description: string;
  source_bank_account?: string | null;
  withdrawn_by?: string | null;
  received_by?: string | null;
  remarks?: string | null;
  supporting_doc_path?: string | null;
  supporting_doc_filename?: string | null;
  status: 'VERIFIED' | 'VOIDED';
  created_by_name: string;
  created_at: string;
}

export interface FinanceReimbursement {
  id: string;
  reimbursement_code: string;
  expense_id: string;
  person_name: string;
  person_mobile?: string | null;
  reimbursement_amount: number;
  payment_source: 'BANK' | 'CASH';
  payment_method: string;
  transaction_reference?: string | null;
  reimbursement_date: string;
  proof_bucket?: string | null;
  proof_storage_path?: string | null;
  notes?: string | null;
  status: 'PENDING' | 'PAID' | 'VOIDED';
  created_by_name: string;
  created_at: string;
}

export interface FinanceAdjustment {
  id: string;
  adjustment_code: string;
  target_metric:
    | 'REGISTRATION_COLLECTION'
    | 'DONATION_COLLECTION'
    | 'BANK_SETTLEMENT'
    | 'CATEGORY_EXPENSE'
    | 'BANK_BALANCE'
    | 'CASH_BALANCE';
  category_id?: string | null;
  subcategory_id?: string | null;
  adjustment_type: 'ADDITION' | 'DEDUCTION';
  amount: number;
  effective_date: string;
  reason: string;
  supporting_bucket?: string | null;
  supporting_storage_path?: string | null;
  supporting_filename?: string | null;
  approval_status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'VOIDED';
  approved_by_name?: string | null;
  approved_at?: string | null;
  created_by_name: string;
  created_at: string;
}

export interface FinanceApprovalHistoryItem {
  id: string;
  expense_id: string;
  previous_status: string;
  new_status: string;
  decision: string;
  reason?: string | null;
  reviewer_name: string;
  reviewed_at: string;
}

export interface FinanceAuditLogRecord {
  id: string;
  audit_code: string;
  entity_type: string;
  entity_id: string;
  action: string;
  previous_values?: any;
  new_values?: any;
  reason: string;
  performed_by_name: string;
  created_at: string;
}

export interface FinanceMetricBreakdownItem {
  mode: FinanceOperatingMode;
  db: number;
  additions: number;
  deductions: number;
  final: number;
}

export interface FinanceKpiMetrics {
  operatingMode: FinanceOperatingMode;
  perMetricModes: Record<string, FinanceOperatingMode>;
  totalRegistrationCollection: number;
  totalDonationCollection: number;
  gatewayRegistrationCollection?: number;
  cashRegistrationCollection?: number;
  manualRegistrationCollection?: number;
  publicOnlineReg?: number;
  venuePaystationReg?: number;
  venueDirectBkashReg?: number;
  venueVerifiedBankReg?: number;
  venueUnverifiedBankReg?: number;
  directBkashWalletBalance?: number;
  gatewayDonationCollection?: number;
  cashDonationCollection?: number;
  totalOnlineCollection?: number;
  gatewayCharges?: number;
  gatewaySettledGross?: number;
  gatewayStatementCredits?: number;
  actualBankCredits?: number;
  settlementDiscrepancyCount?: number;
  settlementDiscrepancyAmount?: number;
  cashToBankTransfers?: number;
  bankToCashTransfers?: number;
  otherCashReceipts?: number;
  openingBankBalance?: number;
  openingCashBalance?: number;
  totalBankSettlement: number;
  pendingSettlement: number;
  totalApprovedExpenses: number;
  pendingVerification: number;
  pendingApprovalCount: number;
  bankExpenses: number;
  cashExpenses: number;
  personalAdvanceExpenses: number;
  reimbursementsPaid: number;
  reimbursementsBank?: number;
  reimbursementsCash?: number;
  outstandingReimbursements: number;
  availableBankBalance: number;
  availableCashBalance: number;
  totalAvailableBalance?: number;
  missingReceiptCount: number;
  missingReceiptAmount: number;
  breakdown: {
    registrationCollection: FinanceMetricBreakdownItem;
    donationCollection: FinanceMetricBreakdownItem;
    bankSettlement: FinanceMetricBreakdownItem;
    totalExpenses: FinanceMetricBreakdownItem;
  };
  computedAt: string;
}

export interface FinanceOverviewTransactionFilter {
  dateFrom?: string;
  dateTo?: string;
  channel?: 'ALL' | 'ONLINE' | 'OFFLINE';
  source?: 'ALL' | 'REGISTRATION' | 'DONATION' | 'SETTLEMENT' | 'EXPENSE' | 'OTHER';
  account?: 'ALL' | 'CASH' | 'BANK';
  settlementStatus?: 'ALL' | 'SETTLED' | 'PENDING';
  approvalStatus?: 'ALL' | 'APPROVED' | 'PENDING_APPROVAL';
  search?: string;
  limit?: number;
  offset?: number;
}

export interface FinanceOverviewTransactionItem {
  tx_id: string;
  tx_date: string;
  tx_at?: string | null;
  description: string;
  transaction_type: string;
  source: 'REGISTRATION' | 'DONATION' | 'SETTLEMENT' | 'EXPENSE' | 'OTHER';
  channel: 'ONLINE' | 'OFFLINE';
  account_bucket: 'CASH' | 'BANK';
  payment_method: string;
  amount: number;
  direction: 'INFLOW' | 'OUTFLOW' | 'TRANSFER';
  settlement_status: 'SETTLED' | 'GATEWAY_COLLECTED' | 'PENDING' | 'DISCREPANCY';
  approval_status: 'APPROVED' | 'PENDING_APPROVAL';
  reference_no?: string | null;
}

export interface FinanceOverviewTransactionsResponse {
  success: boolean;
  totalCount: number;
  filteredInflow: number;
  filteredOutflow: number;
  items: FinanceOverviewTransactionItem[];
  error?: string;
}

export interface FinanceVisibilityToggles {
  registrationCollection: boolean;
  donationCollection: boolean;
  bankSettlement: boolean;
  totalExpenses: boolean;
  availableBankBalance: boolean;
  categoryCards: boolean;
  charts: boolean;
  transactionHistory: boolean;
  popupTransactionHistory?: boolean;
  receiptPreviews: boolean;
  responsiblePersonNames: boolean;
  lastUpdatedDate: boolean;
}

export interface FinancePublicationSettings {
  id: string;
  is_enabled: boolean;
  is_published: boolean;
  visibility_toggles: FinanceVisibilityToggles;
  homepage_position: FinanceHomepagePosition;
  publish_start_at_dhaka?: string | null;
  unpublish_at_dhaka?: string | null;
  published_at?: string | null;
  published_by_name?: string | null;
  updated_at?: string;
  updated_by_name?: string;
}

export interface FinanceHomepageLayout {
  id: string;
  width_mode: FinanceLayoutWidth;
  alignment: FinanceLayoutAlignment;
  density: FinanceLayoutDensity;
  section_order: string[];
  component_order: string[];
  updated_at?: string;
}

export interface FinanceSyncSettings {
  id: string;
  operating_mode: FinanceOperatingMode;
  per_metric_modes: Record<string, FinanceOperatingMode>;
  auto_refresh_enabled: boolean;
  auto_refresh_interval_sec: number;
  opening_bank_balance: number;
  opening_cash_balance: number;
  last_sync_at?: string | null;
  last_sync_status: 'SUCCESS' | 'ERROR' | 'RUNNING' | 'NEVER';
  last_sync_error?: string | null;
  updated_at?: string;
}

export interface FinanceAdminDashboardSnapshot {
  metrics: FinanceKpiMetrics;
  categories: FinanceCategory[];
  weeklySettlements: Array<{ week_start: string; total_settled: number; settlement_count: number }>;
  monthlyExpenses: Array<{ month_key: string; total_spent: number; tx_count: number }>;
  recentExpenses: any[];
  pendingApprovals: any[];
  syncSettings: FinanceSyncSettings;
  publicationSettings: FinancePublicationSettings;
  homepageLayout: FinanceHomepageLayout;
}

export interface FinancePublicProjection {
  visible: boolean;
  isPreview?: boolean;
  homepagePosition: FinanceHomepagePosition;
  visibilityToggles?: FinanceVisibilityToggles;
  layout?: FinanceHomepageLayout;
  kpis?: {
    registrationCollection: number | null;
    donationCollection: number | null;
    bankSettlement: number | null;
    totalExpenses: number | null;
    availableBankBalance: number | null;
    lastUpdatedAt: string | null;
  };
  categories?: Array<{
    id: string;
    slug: string;
    nameEn: string;
    nameBn: string;
    icon: string;
    color: string;
    sortOrder: number;
    totalSpent: number;
    expenseCount: number;
    subcategories: Array<{
      id: string;
      nameEn: string;
      nameBn: string;
      sortOrder: number;
      totalSpent: number;
      expenseCount: number;
    }>;
  }>;
  transactions?: Array<{
    id: string;
    expense_code: string;
    category_id: string;
    category_name_en: string;
    category_name_bn: string;
    subcategory_id?: string | null;
    subcategory_name_en?: string | null;
    subcategory_name_bn?: string | null;
    title: string;
    title_bn?: string | null;
    description: string;
    description_bn?: string | null;
    amount: number;
    expense_date: string;
    responsible_name?: string | null;
    vendor_name?: string | null;
    receipt_missing: boolean;
    approved_documents: Array<{
      id: string;
      documentCode: string;
      documentType: FinanceDocumentType;
      fileFormat: string;
      publicVisibility: FinanceDocumentPublicVisibility;
    }>;
  }>;
  transactionsTotal?: number;
  page?: number;
  pageSize?: number;
}

export interface FinanceExpenseSearchFilters {
  query?: string;
  categoryId?: string;
  subcategoryId?: string;
  status?: string;
  paymentMethod?: string;
  paymentSource?: string;
  receiptStatus?: 'ALL' | 'HAS_RECEIPT' | 'MISSING_RECEIPT' | 'NO_DOCUMENT';
  dateFrom?: string;
  dateTo?: string;
  responsiblePerson?: string;
}

export type FinanceAccountBucket = 'CASH' | 'BANK' | 'PENDING_GATEWAY';

export type FinanceQuickDatePreset = 'ALL' | 'TODAY' | 'YESTERDAY' | 'LAST_7_DAYS' | 'THIS_MONTH' | 'CUSTOM';

export type FinanceAccountEntityKind =
  | 'OPENING_SETTING'
  | 'HAND_CASH'
  | 'CASH_LEDGER'
  | 'EXPENSE'
  | 'BANK_SETTLEMENT'
  | 'REIMBURSEMENT'
  | 'ADJUSTMENT'
  | 'ONLINE_REGISTRATION'
  | 'ONLINE_DONATION'
  | 'AUDIT_DELETED';

export interface FinanceAccountHistoryFilter {
  search?: string;
  dateFrom?: string;
  dateTo?: string;
  txType?: string;
  flowType?: 'ALL' | 'CREDIT' | 'DEBIT';
  paymentStatus?: string;
  lifecycleState?: 'ALL' | 'ACTIVE' | 'VOIDED' | 'DELETED' | 'CORRECTED';
  minAmount?: string;
  maxAmount?: string;
  sortOrder?: 'DESC' | 'ASC';
  page?: number;
  pageSize?: number;
}

export interface FinanceAccountHistoryItem {
  entity_kind: FinanceAccountEntityKind;
  entity_id: string;
  tx_code: string;
  sort_date: string;
  sort_at: string;
  tx_date: string;
  tx_at: string;
  transaction_type: string;
  party_name?: string | null;
  party_mobile?: string | null;
  description: string;
  payment_source: string;
  payment_method: string;
  reference_no?: string | null;
  credit_amount: number;
  debit_amount: number;
  net_effect: number;
  running_balance: number;
  original_amount?: number | null;
  gross_amount?: number | null;
  gateway_charge?: number | null;
  net_settlement_amount?: number | null;
  settled_amount?: number | null;
  outstanding_amount?: number | null;
  settlement_date?: string | null;
  linked_bank_settlement_ref?: string | null;
  payment_status: string;
  lifecycle_state: 'ACTIVE' | 'VOIDED' | 'DELETED' | 'CORRECTED';
  is_corrected: boolean;
  receipt_count: number;
  receipt_missing: boolean;
  primary_doc_id?: string | null;
  created_by_name: string;
  created_at: string;
  last_modified_by?: string | null;
  last_modified_at?: string | null;
  raw_payload?: Record<string, any> | null;
}

export interface FinanceAccountHistorySummary {
  openingBalance: number;
  totalCredits: number;
  totalDebits: number;
  closingBalance: number;
  unallocatedSettlementAmount: number;
  onlineGrossCollection: number;
  onlineGatewayCharges: number;
  onlineNetCollection: number;
  activeCount: number;
  voidedCount: number;
  deletedCount: number;
  correctedCount: number;
}

export interface FinanceAccountHistoryResponse {
  success: boolean;
  bucket: FinanceAccountBucket;
  summary: FinanceAccountHistorySummary;
  totalCount: number;
  page: number;
  pageSize: number;
  items: FinanceAccountHistoryItem[];
  error?: string;
}

export interface FinanceMutationImpactSnapshot {
  availableCashBalance: number;
  availableBankBalance: number;
  pendingSettlement: number;
  totalAvailableBalance: number;
  totalApprovedExpenses: number;
  totalRegistrationCollection: number;
  totalDonationCollection: number;
}

export interface FinanceMutationImpactPreview {
  success: boolean;
  allowed: boolean;
  blockedReason?: string | null;
  before: FinanceMutationImpactSnapshot;
  after: FinanceMutationImpactSnapshot;
  error?: string;
}

export type FinanceRevenueSourceKey =
  | 'ONLINE_REGISTRATION'
  | 'OFFLINE_REGISTRATION'
  | 'ONLINE_DONATION'
  | 'OFFLINE_DONATION'
  | 'OTHER_INCOME'
  | 'GATEWAY_CHARGES'
  | 'REFUNDS'
  | 'ADJUSTMENTS';

export interface FinanceRevenueBreakdown {
  success: boolean;
  operatingMode: FinanceOperatingMode;
  registrationMode: FinanceOperatingMode;
  donationMode: FinanceOperatingMode;
  computedAt: string;
  netVerifiedRevenue: number;
  grossCollectionsExclGateway: number;
  grossCollectionsInclGateway: number;
  totalDeductions: number;
  onlineRegistration: {
    baseFee: number;
    parentFee: number;
    net: number;
    count: number;
    publicOnline?: { net: number; count: number };
    venuePaystation?: { net: number; count: number };
    venueDirectBkash?: { net: number; count: number };
    venueVerifiedBank?: { net: number; count: number };
  };
  offlineRegistration: {
    net: number;
    count: number;
  };
  manualRegistrationCollection?: {
    net: number;
    count: number;
  };
  onlineDonation: {
    regLinked: number;
    regLinkedCount: number;
    standalone: number;
    standaloneCount: number;
    net: number;
    count: number;
  };
  offlineDonation: {
    net: number;
    count: number;
  };
  otherVerifiedIncome: {
    net: number;
    count: number;
  };
  gatewayCharges: {
    onRegistrations: number;
    onRegistrationsCount: number;
    onSettlements: number;
    total: number;
  };
  refunds: {
    registrations: number;
    registrationsCount: number;
    donations: number;
    donationsCount: number;
    total: number;
    count: number;
  };
  adjustments: {
    regAdditions: number;
    regDeductions: number;
    donAdditions: number;
    donDeductions: number;
    additions: number;
    deductions: number;
    net: number;
    count: number;
  };
  excluded: {
    internalTransfers: number;
    openingBalances: number;
  };
  paymentManagement: {
    legacyRegPortalTotalPaid: number;
    paidRegistrationsCount: number;
    todayVerifiedCount: number;
    pendingPaymentsCount: number;
    pendingPaymentsAmount: number;
    failedPaymentsCount: number;
  };
  reconciliation: {
    legacyRegPortalTotalPaid: number;
    netVerifiedRevenue: number;
    differenceTotal: number;
    plusStandaloneOnlineDonations: number;
    plusOfflineDonations: number;
    plusOfflineRegistrationsDiff: number;
    plusOutsidePortalElectronicDiff?: number;
    plusOtherVerifiedIncome: number;
    lessGatewayChargesInLegacy: number;
    lessSettlementGatewayFees?: number;
    plusOperatingModeAndAdjDiff: number;
    explainedDifference: number;
    unresolvedDifference: number;
    isFullyReconciled: boolean;
  };
  separateBalances: {
    availableCashBalance: number;
    availableBankBalance: number;
    totalAvailableBalance: number;
    pendingGatewaySettlement: number;
    directBkashWalletBalance?: number;
    venueUnverifiedBankReg?: number;
    totalBankSettlement: number;
    totalApprovedExpenses: number;
  };
}

export type FinanceRegistrationCollectionBucket =
  | 'REGISTRATION_PAYMENT'
  | 'MANUAL_REGISTRATION'
  | 'PUBLIC_ONLINE_REG'
  | 'VENUE_PAYSTATION_REG'
  | 'VENUE_DIRECT_BKASH_REG'
  | 'VENUE_BANK_TRANSFER_REG'
  | 'MANUAL_CASH_REG';

export interface FinanceRegistrationCollectionDetailItem {
  registration_number: string;
  participant_name: string;
  category: string;
  source_label: string;
  resolved_provider: string;
  linked_student_reg_id?: string | null;
  linked_student_name?: string | null;
  linked_student_category?: string | null;
  approved_amount: number;
  gateway_charge: number;
  payment_method: string;
  transaction_reference?: string | null;
  paid_at: string;
  paid_date: string;
  registration_approval_status: string;
  financial_approval_status: string;
  approved_by?: string | null;
  settlement_status: string;
}

export interface FinanceRegistrationCollectionDetailsResponse {
  success: boolean;
  bucket: string;
  totalCount: number;
  filteredTotalAmount: number;
  page: number;
  pageSize: number;
  items: FinanceRegistrationCollectionDetailItem[];
  error?: string;
}

export interface FinanceManualReconciliationPreview {
  success: boolean;
  openingCashBalance: number;
  openingBankBalance: number;
  existingRegistrationAdjustmentNet: number;
  existingCashAdjustmentNet: number;
  approvedManualCash: {
    totalCount: number;
    totalAmount: number;
    alreadyLinkedHcsCount: number;
    alreadyLinkedHcsAmount: number;
    missingHcsCount: number;
    missingHcsAmount: number;
  };
  misclassifiedNonPaystation: {
    directBkashCount: number;
    directBkashAmount: number;
    bankTransferCount: number;
    bankTransferAmount: number;
  };
  quarantinedExceptions: {
    count: number;
    items: Array<Record<string, unknown>>;
  };
  unmatchedCashSample: Array<Record<string, unknown>>;
}

export interface FinanceRevenueSourceDetailItem {
  id: string;
  date: string;
  label: string;
  sublabel?: string | null;
  method: string;
  channel: 'ONLINE' | 'OFFLINE';
  reference?: string | null;
  baseAmount?: number;
  parentAmount?: number;
  donationAmount?: number;
  gatewayCharge: number;
  netAmount: number;
  grossAmount: number;
  status: string;
}

export interface FinanceRevenueSourceDetailsResponse {
  success: boolean;
  source: FinanceRevenueSourceKey;
  totalCount: number;
  limit: number;
  offset: number;
  items: FinanceRevenueSourceDetailItem[];
  error?: string;
}

export interface OfficialFinancialReportCategory {
  id: string;
  slug: string;
  nameEn: string;
  nameBn: string;
  budgetAllocated: number;
  sortOrder: number;
  txCount: number;
  cashExpenses: number;
  bankExpenses: number;
  personalAdvanceExpenses: number;
  totalExpenses: number;
}

export interface OfficialFinancialReportExpenseItem {
  expenseCode: string;
  expenseDate: string;
  categoryNameEn: string;
  categoryNameBn: string;
  title: string;
  titleBn: string;
  description: string;
  descriptionBn: string;
  vendorName: string;
  paymentSource: string;
  paymentMethod: string;
  reference?: string | null;
  amount: number;
  status: string;
  receiptMissing: boolean;
  receiptCode?: string | null;
}

export interface OfficialFinancialReportSettlementRow {
  code: string;
  date: string;
  description: string;
  bankAccountLabel?: string | null;
  bankRef?: string | null;
  amount: number;
  gatewaySettledAmount: number;
  bankStatementCredit: number;
  gatewayFeeDeducted: number;
  reconciled: boolean;
}

export interface OfficialFinancialReportData {
  success: boolean;
  meta: {
    reportRef: string;
    eventYear: number;
    institutionEn: string;
    institutionBn: string;
    eventNameEn: string;
    eventNameBn: string;
    operatingMode: FinanceOperatingMode;
    isAllTime: boolean;
    dateFrom: string | null;
    dateTo: string | null;
    generatedAt: string;
    generatedAtDhaka: string;
    lastSyncAt: string;
    preparedByName: string;
    docsAttachedCount: number;
    missingReceiptCount: number;
    missingReceiptAmount: number;
  };
  opening: {
    openingCash: number;
    openingBank: number;
    openingPendingGateway: number;
    totalOpeningBalance: number;
  };
  income: {
    onlineRegBase: number;
    onlineRegCount: number;
    offlineReg: number;
    offlineRegCount: number;
    parentFee: number;
    parentFeeCount: number;
    otherReg: number;
    onlineDonRegLinked: number;
    onlineDonRegLinkedCount: number;
    onlineDonStandalone: number;
    onlineDonStandaloneCount: number;
    offlineDon: number;
    offlineDonCount: number;
    patronSponsorship: number;
    otherCashIncome: number;
    otherCashIncomeCount: number;
    approvedAdjAdd: number;
    approvedAdjDed: number;
    approvedAdjCount: number;
    gatewayChargesOnReg: number;
    gatewayChargesRegCount: number;
    gatewayChargesOnSettlement: number;
    refundsReg: number;
    refundsRegCount: number;
    refundsDon: number;
    refundsDonCount: number;
    totalRegistrationNet: number;
    totalDonationNet: number;
    grossExclGateway: number;
    grossInclGateway: number;
    totalDeductions: number;
    netRevenue: number;
  };
  expenditure: {
    categories: OfficialFinancialReportCategory[];
    items: OfficialFinancialReportExpenseItem[];
    approvedTotal: number;
    cashTotal: number;
    bankTotal: number;
    personalAdvanceTotal: number;
    pendingTotal: number;
    pendingCount: number;
    voidedCount: number;
  };
  cashFlow: {
    cashInHand: {
      openingCash: number;
      offlineCollections: number;
      otherCashReceipts: number;
      bankToCash: number;
      cashExpenses: number;
      cashToBank: number;
      cashAdjustmentsNet: number;
      closingCash: number;
    };
    bankAccount: {
      openingBank: number;
      gatewaySettlements: number;
      cashToBank: number;
      otherBankCredits: number;
      bankExpenses: number;
      bankToCash: number;
      closingBank: number;
    };
    gateway: {
      openingUnsettled: number;
      onlineCollections: number;
      gatewayCharges: number;
      refundsAndAdj: number;
      settledIntoBank: number;
      remainingPendingSettlement: number;
    };
    settlementRows: OfficialFinancialReportSettlementRow[];
    settlementCount: number;
    settlementDiscrepancyCount: number;
    settlementDiscrepancyAmount: number;
  };
  liabilities: {
    outstandingReimbursements: number;
    pendingReimbursements: Array<{
      code: string;
      date: string;
      personName: string;
      amount: number;
      paymentSource: string;
      status: string;
    }>;
    pendingExpensesTotal: number;
    pendingExpenses: Array<{
      code: string;
      date: string;
      title: string;
      titleBn: string;
      categoryNameEn: string;
      categoryNameBn: string;
      vendorName: string;
      paymentSource: string;
      amount: number;
      status: string;
    }>;
    refundsTotal: number;
    refunds: Array<{
      id: string;
      date: string;
      kind: 'REGISTRATION' | 'DONATION';
      party: string;
      method: string;
      amount: number;
    }>;
    totalLiabilities: number;
  };
  monthlyTrend: Array<{
    monthKey: string;
    income: number;
    expense: number;
  }>;
  reconciliation: {
    isReconciled: boolean;
    totalAvailableBalance: number;
    pendingGatewaySettlement: number;
    netSurplusOrDeficit: number;
    cashLedgerDiff: number;
    bankLedgerDiff: number;
    pendingGatewayDiff: number;
    availableBalanceDiff: number;
    revenueIdentityDiff: number;
    unexplainedDifference: number;
    authoritative: {
      availableCashBalance: number;
      availableBankBalance: number;
      totalAvailableBalance: number;
      pendingSettlement: number;
    } | null;
  };
}
