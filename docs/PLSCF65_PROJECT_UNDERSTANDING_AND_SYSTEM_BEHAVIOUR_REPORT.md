# PLSCF65 — Project Understanding and System Behaviour Report

**Project:** Police Lines School & College, Faridpur (PLSCF) — 65 Years Grand Reunion 2027 Platform  
**Prepared For:** External Technical Consultant (Pre-Remediation Architecture & Compatibility Briefing)  
**Assessment Methodology:** Non-Destructive, Read-Only Static Source, Configuration, Test, Documentation, and SQL Migration Reconstruction  
**Audit Snapshot Date:** 2026-12-27  
**Repository Baseline:** `1` frontend SPA (`src/` — 288 files), `5` disabled Vercel API routes (`api/`), `6` active Supabase Edge Function directories (`supabase/functions/`), `143` chronological SQL migrations (`supabase/migrations/`), `51` static public assets (`public/`), `63` unit/integration test files (`src/utils/*.test.ts`), and `33` existing repository documents (`docs/`).  

> [!IMPORTANT]
> **Evidentiary & Safety Boundaries**
> - **Read-Only Guarantee:** Zero application files, migrations, database grants, Edge Functions, or deployment configs were modified during this analysis. No live production endpoints, PayStation transactions, or Supabase projects were queried or tested.
> - **Secret & PII Redaction:** Zero live credentials, `.env` secret values, database connection strings, real attendee records, session tokens, or live QR token values appear in this report.
> - **Evidence Taxonomy Used Throughout This Report:**
>   - **[IMPLEMENTED]** — Behaviour directly verified in active `src/`, `api/`, `supabase/functions/`, and cumulative `supabase/migrations/` files.
>   - **[DOCUMENTED]** — Explicit requirements, architecture notes, or historical findings recorded in `docs/*.md`, migration headers, or `src/utils/*.test.ts`. Notice where earlier March/December documents have already been superseded by May–June 2027 code/migrations.
>   - **[INFERRED / UNVERIFIED RUNTIME]** — Live deployed state that cannot be observed offline (e.g., actual `pg_policies` / `system_settings` / `souvenir_settings` rows in production Supabase, active Vercel/Edge secret values, PayStation Merchant Panel IPN configuration, and `pg_cron` scheduling state).

---

## 1. PROJECT OVERVIEW

### 1.1 What This Website Actually Does
**[IMPLEMENTED]** The PLSCF65 platform is a bilingual (**Bangla / English**) web portal and operational **Event Enterprise Resource Planning (ERP) system** built for the **65th Anniversary Grand Reunion 2027** of **Police Lines School & College, Faridpur** (established 1962). To the general public, it functions as a reunion information website, digital registration and online payment portal, community donation showcase, verifiable digital ID/ticket pass portal, and interactive 3D flipbook magazine ("Souvenir"). Behind the public storefront, it operates as a complete multi-department administrative control center covering venue desk enrollments, treasury and expense accounting, 5-digit card serial issuance, print-ready ID card manufacturing, and live event-day QR scanning for gate entry, meals, and T-shirt/kit distribution.

### 1.2 Primary Objectives
1. **Self-Service Alumni & Current Student Enrollment:** Enable former students (alumni batches `1962–2025` per frontend rules) and pre-verified current students (Class `6–12` via pre-loaded institutional Student IDs) to register online, upload portraits, optionally add eligible guardians/parents, and pay via Bangladesh's PayStation payment gateway without creating a persistent participant login account.
2. **Assisted Venue Desk & Offline Enrollment:** Support non-technical helpdesk officers at campus booths to enroll participants who pay via Cash, direct bKash, or Bank Transfer, or initiate PayStation checkout on behalf of walk-in attendees, under two-step approval (Registration Approval vs Financial Approval).
3. **Fundraising & Community Transparency:** Collect online and offline donations (with optional anonymity), issue sharable Thank You Cards, rank verified donors on a Hall of Fame leaderboard, and publish real-time curated financial summaries and approved expense ledgers to the public homepage.
4. **High-Integrity Event-Day Logistics:** Prevent gate crashing and duplicate meal/kit claims using unique 6-character alphanumeric QR tokens (`qr_token`), isolated department scanner dashboards (`GATE`, `BREAKFAST`, `LUNCH`, `DINNER`, `DRESS`, `FINANCE`), scheduled meal-time windows (`Asia/Dhaka`), and separate guest/staff pass lifecycles.
5. **Dual-Engine Treasury Governance:** Track every BDT collected across online gateway, hand cash, bank settlements, inter-account transfers (`Cash <-> Bank`), categorized expenses with receipt vaults, personal advance reimbursements, and bilingual 16-section official audit PDF reports.
6. **Digital Heritage Publishing (Souvenir):** Collect community memories, articles, poems, and photographs from alumni, students, teachers, and guardians, moderate them through an editorial team workflow, arrange chapters/layouts, and publish an interactive page-flipping digital Souvenir book.

### 1.3 Target Audience
- **Alumni (Former Students):** Graduated batches from 1962 onward (online and venue enrollment, family/guardian pass for eligible female alumni, donations, souvenir submissions).
- **Current Students & Guardians:** Pre-enrolled institutional students verified by Student ID (`current_student_ids`), plus one optional parent/guardian pass where eligible.
- **Public Community & Well-Wishers:** Donors, visitors browsing public notices, photo gallery, organizing committee directory, and published financial transparency reports.
- **VIP Guests & Event Operational Staff:** Holders of non-registrant Guest Passes (`GST-*`) and Staff Duty Cards (`STF-*`) used for gate entry and pavilion meals.
- **Organizing Secretariat & Role-Based Teams:** Five portal administration roles (`super_admin`, `admin`, `moderator`, `finance_manager`, `registration_officer`), seven venue scanner roles (`SUPER_ADMIN`, `GATE_STAFF`, `BREAKFAST_STAFF`, `LUNCH_STAFF`, `DINNER_STAFF`, `DRESS_STAFF`, `FINANCE_STAFF`), and five Souvenir editorial roles.

### 1.4 Event Management Structure
**[IMPLEMENTED]** Governance is organized around a single sovereign executive tier (`super_admin`) supported by delegated domain teams:
- **Strategic & Financial Sovereign Control:** `super_admin` controls system open/close gates, fee amounts, `Central Finance & Expenses`, user account creation/suspension, database limits monitor, CMS pages, and final approvals.
- **Departmental Portal Segregation (`PORTAL_ROLE_CONFIGS`):** Dedicated branded login routes (`/dashboard/super-admin`, `/dashboard/admin`, `/dashboard/moderator`, `/dashboard/finance`, `/dashboard/registration` and `/admin/*` equivalents) enforce separation of duties so a registration desk officer cannot edit central expenses, and a finance manager cannot alter event scanner settings.
- **Organizing Committees & Sub-Committees:** Hierarchical leadership directory (`organizing_committees` → `organizing_sub_committees`) managed dynamically in Admin and rendered publicly with phone privacy toggles (`organizing_committee_members_public`).
- **Event-Day Field Stations (`/scanner`):** Dedicated mobile/tablet scanner portal separating gate entry, three individual meal counters, kit distribution, and on-site cash collection.

### 1.5 Operational Model & Business Requirements
For a non-technical project owner, the platform runs on a **Strict Separation Between Pending Intent and Verified Entitlement**:
- Filling out a registration form or receiving a cash voucher **does not** grant campus entry or food coupons.
- **Online registrants** only receive an active QR pass after PayStation confirms full payment server-side and promotes their temporary `pending_orders` record into `registrations_2027` (and `guardian_registrations_2027` when applicable).
- **Walk-in venue registrants** enter an isolated staging queue (`manual_registrations`) and only become active QR pass holders once authorized administrators approve **both** their identity/eligibility (`registration_approval_status = 'approved'`) and their payment (`financial_approval_status = 'approved'`).
- **Uniform Convenience Fee Model:** Every online PayStation checkout (registrations, guardian add-ons, donations, and PayStation venue orders) automatically adds a **2% gateway convenience charge** on top of the subtotal (`calculateGatewayCharge`), while **Hand Cash** transactions carry **৳0 gateway charge**.

### 1.6 Registration & Financial Lifecycles (Non-Technical Summary)
- **Registration Lifecycle:** Draft Entry (local browser auto-save + optional photo compression ≤ 200 KB) → Pre-Payment Validation & 15-Minute Student ID Lock (current students only) → Server Invoice Creation (`pending_orders`) → PayStation Checkout → Server Verification / IPN / 48-Hour Background Recovery → Promotion to Master Registry (`registrations_2027` + optional `guardian_registrations_2027`) → Global 5-Digit Card Serial Assignment (`00450`–`99999`) → Digital Ticket / Printed ID Card → Event-Day QR Check-in, Kit Pickup, and Meal Scans.
- **Financial Management Model:** Income enters through three streams: (a) **Online PayStation** (lands in `Pending Gateway Settlement` until settled via a bank settlement record `STL-*`), (b) **Venue Hand Cash / Direct Treasury Hand Cash (`HCS-*`)** (immediately increases `Available Cash Balance` when posted), and (c) **Venue bKash / Bank Transfers** (tracked via `MANUAL_BKASH` / `MANUAL_BANK` source attribution in Central Finance). Outflows follow an auditable pipeline: Expense Draft → Submission → Document Proof Verification → Multi-Stage Approval → Bank/Cash/Personal Advance Deduction → Reimbursement (if Personal Advance) → Public Transparency Projection.

### 1.7 Public vs Administrative Functionality
- **Public (No Login Required):** Homepage & CMS sections, bilingual EN/BN toggle, Registration form + PayStation checkout, Payment recovery banner, Donation page + Hall of Fame + Personal Donation History search, International wire guidance page, Ticket & Donation Lookup, Official Ticket / ID Card view, Organizing Committee directory, Notice Board, Gallery, About/Contact & Inquiry submission, Published Financial Transparency dashboard, Digital Souvenir flipbook reader, Souvenir public submission & tracking portal.
- **Administrative / Staff (Login Required):** Role directory & 5 administrative portals (`AdminDashboard`), Department & Multi-Station QR Scanners (`ScannerPortal`), Manual Registration Desk & Dual Approval Console, Student ID Roster manager, Bulk ID Card & ZIP/PDF Print Studio, Guest & Staff Batch Card managers, Central Finance & Expenses Treasury + 16-section Official PDF Report, Legacy Staff Finance & Budget tabs, Souvenir Editorial Staff Portal (`/souvenir/staff`) & Management Studio, User Access Management, Unified Audit Trail, System Governance & Home Section Visibility Controls, Supabase Resource Limits monitor.

---

## 2. COMPLETE TECHNOLOGY ARCHITECTURE

### 2.1 Actual Verified Technology Stack

| Layer | Technology / Package | Exact Repository Version / Evidence | Purpose |
| :--- | :--- | :--- | :--- |
| **UI Runtime** | React + React DOM | `react@^19.0.1` (`react-dom@^19.0.1` per `package.json`) | Component UI, lazy route code-splitting (`React.lazy` in `src/App.tsx:39-51`) |
| **Language & Build** | TypeScript + Vite | `typescript@~7.0.2` (dev), `vite@8.3.0`, `@vitejs/plugin-react@6.0.1` | Compilation, ES2020 bundle splitting (`manualChunks` in `vite.config.ts:18-32`), `sourcemap: false` |
| **Styling & Icons** | Tailwind CSS v4 + Lucide | `@tailwindcss/vite@^4.2.2`, `tailwindcss@^4.2.2`, `lucide-react@^1.45.0` | Utility-first styling, Fontshare (`Clash Display`, `Satoshi`) |
| **Backend-as-a-Service** | Supabase JS Client | `@supabase/supabase-js@^2.119.0` | Auth (JWT sessions), PostgREST RPC/table calls, Realtime channels, Storage |
| **Database Engine** | PostgreSQL (Supabase) | `143` SQL migrations in `supabase/migrations/` | `94` active tables, `3` views, `34` triggers, `242` functions (`217` `SECURITY DEFINER`), RLS policies |
| **Serverless Compute** | Supabase Edge Functions (Deno) | `6` functions under `supabase/functions/` (Std `0.168.0` / `@supabase/supabase-js@2`) | Payment gateway proxy/IPN/recovery, rate-limited ticket lookup, QR verification, audit HMAC, finance docs, souvenir API |
| **Legacy Hosting API** | Vercel Serverless Routes (`api/`) | `4` JS/TS handlers + `api/tsconfig.json` | Permanently returns **HTTP `410 GONE`** (`LEGACY_ENDPOINT_DISABLED`) — replaced by Edge Functions |
| **Payment Gateway** | PayStation Bangladesh | `api.paystation.com.bd` / `sandbox.paystation.com.bd` | Hosted checkout (`bKash`, `Nagad`, `Rocket`, cards), `/transaction-status`, `/v2/transaction-status`, IPN |
| **QR & Document Engines** | `qrcode`, `jsqr`, `jspdf`, `jszip`, `html2canvas` | `qrcode@^1.5.4`, `jsqr@^1.4.0`, `jspdf@^4.2.1`, `jszip@^3.10.2`, `html2canvas@^1.4.1` | Camera/manual QR scan, SVG-to-Canvas-to-PDF/ZIP ID cards (single/A4 9-up/duplex), financial PDFs |
| **Sanitization** | DOMPurify | `dompurify@^3.4.17` | Client HTML sanitization (`security.ts`, `souvenirMedia.ts`, rich-text Souvenir viewer) |
| **Static Legacy Vendors** | jQuery + turn.js | `public/assets/souvenir/vendor/jquery.min.js` (`v3.6.0`), `turn.js` (`4th release`, `2012`) | Interactive 3D magazine page-flip effect inside `SouvenirPage` / `initSouvenirBook.ts` |
| **Hosting & Edge Routing** | Vercel + Cloudflare/Netlify compat headers | `vercel.json`, `public/_headers` | Static SPA hosting, same-origin `/rest/v1/*` proxy rewrite, `noindex` headers for admin/ticket paths |
| **Test Framework** | Node TSX Test Runner | `tsx@^4.21.0` (`npm test` -> `tsx --test src/utils/*.test.ts`) | `674` automated tests across `30` runnable test suites in current state |

### 2.2 Detailed Architecture Breakdown
- **Backend Architecture & Evolution:** Initially built with both Vercel `/api/*` handlers and permissive client-direct Supabase table access, the platform was hardened into a **hybrid Edge-centric architecture**:
  1. Direct browser-to-Supabase PostgREST calls handle public CMS reads, governance subscriptions, stats RPCs, and authenticated admin/staff operations constrained by PostgreSQL RLS and `SECURITY DEFINER` RPCs.
  2. Sensitive unauthenticated or external-secret operations (`PayStation` initiation/verification/IPN/reconciliation, hashed ticket lookup rate-limiting, service-role signed storage URLs, HMAC audit logs, Souvenir contributor throttling) execute inside **6 Deno Edge Functions** holding `SUPABASE_SERVICE_ROLE_KEY` and server secrets.
  3. All 4 legacy routes in `api/` (`registrations_2027.ts`, `paystation/initiate-payment.ts`, `paystation/ipn.ts`, `paystation/transaction-status.ts`) are stubbed with `res.status(410)` (`Cache-Control: no-store`).
- **Supabase Services & Extensions:**
  - **PostgreSQL + PostgREST:** Exposed directly via Supabase URL and re-proxied through `vercel.json` (`/rest/v1/:path*` → `https://hnthoszbkhvygoowtvau.supabase.co/rest/v1/:path*`).
  - **Supabase Auth:** Email/password authentication (`signInWithPassword`), JWT claims (`auth.uid()`, `request.jwt.claim.role`), bridged to custom profile tables (`admin_accounts`, `staff_accounts`, `souvenir_staff`) via `auth_user_id`.
  - **Supabase Realtime & Scheduled Jobs (`pg_cron` / `pg_net`):** Used for live governance (`portal_fee_settings_live_sync`), meal controls, and `reconcile-pending-orders` background cron trigger (`20270502000000`).
  - **Supabase Storage (`6` confirmed active buckets in migrations; plus `payment-receipts` referenced in RLS/policies and `souvenir-*` logical buckets):** See Section 10.6 for complete bucket inventory and privacy exposure flags.
- **Third-Party Integrations (Evidence-Verified Scope):**
  - **Confirmed External Services:** PayStation Payment Gateway (`api.paystation.com.bd`, `sandbox.paystation.com.bd`), Fontshare CDN (`api.fontshare.com`, `cdn.fontshare.com`), Unsplash campus fallback image (`images.unsplash.com`), and Supabase Cloud (`hnthoszbkhvygoowtvau.supabase.co`).
  - **Explicitly Absent Services:** Inspection of all `src/` and `supabase/functions/` files confirms **zero live SMS gateway (e.g., SSL Wireless/Twilio), zero live transactional email / SMTP / Resend SDK, zero OAuth social login providers, and zero AI/LLM SDK integrations** exist in the codebase. Automated ticket/receipt email or SMS delivery is **not implemented** despite informational card UI copy referencing confirmation expectations.
- **State Management & Client Persistence:** No Redux/Zustand store exists. State combines React hooks (`useState` / `useEffect`) with singleton static service classes (`AppStore`, `EventStore`, `GovernanceSettingsService`, `ManualRegistrationService`, `IdCardStore`, `CommitteeService`, `MealControlService`, `PayStationService`, `CentralFinanceService`). Cross-tab consistency relies on `BroadcastChannel` (`plscf_auth_sync`, `plscf_governance_sync_v1`, `plscf_meal_control_broadcast_v1`, `plscf_committee_sync`, etc.), browser `storage` events, and local cache mirroring in `localStorage` and `sessionStorage`.

### 2.3 System Architecture Diagram

```mermaid
flowchart TB
    subgraph Client["Browser Client (React 19 + Vite 8 SPA)"]
        PublicUI["Public Views: Home, Register, Donate, Lookup, Ticket, Souvenir"]
        StaffUI["Authenticated Consoles: 5 Admin Portals, ScannerPortal, Souvenir Staff"]
        LocalState["Browser Storage & Sync: localStorage drafts, BroadcastChannel, jQuery/turn.js"]
    end

    subgraph Hosting["Vercel Edge & Static Hosting"]
        StaticAssets["Static JS/CSS Chunks & Media with CSP & Security Headers"]
        LegacyAPI["api/* Routes: HTTP 410 Permanently Disabled"]
        RestProxy["Rewrite /rest/v1/* -> Supabase PostgREST"]
    end

    subgraph SupabaseEdge["Supabase Deno Edge Functions (Service Role + Secrets)"]
        PayEF["verify-payment: Initiate, Verify, IPN, Recovery, Reconcile, Donate"]
        LookupEF["secure-ticket-lookup: Rate-Limited ID + 11-Digit Mobile Lookup"]
        VerifyEF["verify-student-id: Staff JWT QR/ID Scanner Gate"]
        AuditEF["admin-audit: Super Admin HMAC-Chained Audit"]
        FinDocEF["finance-documents: Signed Receipt Vault Preview URLs"]
        SouvenirEF["souvenir-api: Public Config, Submit, Staff Login, Moderation"]
    end

    subgraph SupabaseCore["Supabase Core Platform"]
        Auth["Supabase Auth: auth.users JWTs"]
        PG["PostgreSQL DB: 94 Reconstructed Tables, 3 Views, 242 Functions, 34 Triggers"]
        Storage["Supabase Storage Buckets: student-photos, finance-documents, souvenir-*"]
        Cron["pg_cron / Realtime: 48h Order Reconciliation & Live Sync"]
    end

    External["PayStation Bangladesh: Sandbox / Production Checkout & Status APIs"]

    PublicUI --> StaticAssets
    StaffUI --> StaticAssets
    PublicUI --> LocalState
    StaffUI --> LocalState

    PublicUI -->|"PostgREST / RPCs"| RestProxy
    RestProxy --> PG
    PublicUI -->|"supabase.functions.invoke"| PayEF
    PublicUI -->|"Ticket Search"| LookupEF
    PublicUI -->|"Souvenir Actions"| SouvenirEF
    PublicUI -->|"Public Receipts"| FinDocEF

    StaffUI -->|"SignIn / JWT"| Auth
    StaffUI -->|"Direct RLS & RPCs"| PG
    StaffUI -->|"Scanner Auth Check"| VerifyEF
    StaffUI -->|"Admin Audit"| AuditEF
    StaffUI -->|"Souvenir Review / Uploads"| SouvenirEF
    StaffUI -->|"Private Docs & Photos"| Storage

    PayEF -->|"Initiate / /transaction-status"| External
    External -->|"Server IPN POST & Browser Return"| PayEF
    External -.->|"Redirect User Browser"| PublicUI
    Cron -->|"Scheduled Reconcile"| PayEF

    PayEF --> PG
    LookupEF --> PG
    VerifyEF --> PG
    AuditEF --> PG
    FinDocEF --> Storage
    SouvenirEF --> PG
    SouvenirEF --> Storage
    SouvenirEF --> Auth
```

### 2.4 Inter-System Communication Summary
1. **Unauthenticated Public Operations:** Simple read operations (`rpc_get_public_governance_settings`, `rpc_get_public_reunion_stats`, `rpc_get_public_committee_directory`, `rpc_finance_public_transparency`, `notices`, `gallery_media`) call PostgREST RPCs/tables using the public anon/publishable key. Payment flows (`initiate-payment`, `verify-payment`, `record-donation`, `check-recovery-status`, `record-payment-outcome`) invoke the `verify-payment` Edge Function. Ticket searches call `secure-ticket-lookup` first and fall back to PostgreSQL `rpc_lookup_ticket` if the Edge call fails (`supabase.ts:1710-1755`).
2. **Authenticated Staff & Admin Operations:** Clients authenticate via `supabase.auth.signInWithPassword()` (after optional `@username` email resolution via `rpc_resolve_login_email`), receive a Supabase JWT, verify an active non-locked row in `admin_accounts` or `staff_accounts` (or `souvenir_staff` via `souvenir-api`), and then call PostgreSQL RPCs directly with that JWT or invoke privileged Edge Functions (`verify-student-id`, `admin-audit`, `finance-documents`, `souvenir-api`, `verify-payment` admin actions).
3. **Server-to-Gateway Payment Communication:** PayStation merchant credentials (`PAYSTATION_MERCHANT_ID`, `PAYSTATION_PASSWORD`) never touch browser code. `verify-payment` persists an authoritative `pending_orders` row, calls PayStation `/initiate-payment`, returns `payment_url` for browser redirect, and receives PayStation IPN webhooks and return verification queries to confirm amount/status via `/transaction-status` before promoting registrations or donations.

---

## 3. COMPLETE FEATURE INVENTORY

Each module below distinguishes verified implemented behavior (`src/`, `supabase/`) from documented intentions (`docs/`). Legacy disabled `api/*` proxies are excluded as active features and noted under failure/dependency behavior.

### 3.1 Public Storefront, Informational & Community Modules

| Feature | Summary & Technical Profile |
| :--- | :--- |
| **1. Public Homepage & Section Governance** | **Purpose:** Bilingual landing hub displaying hero, registration countdown/fees, live enrollment stats, PayStation payment CTA, published financial transparency block, committee showcase, notices, gallery teaser, and footer.<br>**Users:** Anonymous visitors, prospective alumni/students, donors.<br>**Entry Point:** `/` (`HomePage.tsx`).<br>**Actions:** Switch EN/BN language; click Register/Donate/Lookup/Souvenir/International links; inspect published financial popups.<br>**Business Rules:** Section visibility and ordering are governed dynamically by `system_settings.portal_fee_settings.homePageSections` (`HomePageSectionSetting[]`, 7 toggleable section IDs in `src/types/index.ts:26-44`); fails closed while governance loads (`governanceStatus !== 'ready'`).<br>**Expected & Actual Behaviour:** Renders live stats (`ReunionStatsService` -> `rpc_get_public_reunion_stats` or manual overrides when `registrationStatsControl.sourceMode === 'manual'`), governance banners (`GovernanceClosureNoticeCard`), and published finances (`rpc_finance_public_transparency`). Banner links in Header/Home hide Register only when `isGlobalRegistrationOpen()` is false — meaning if global is ON while alumni & current sub-switches are both OFF, visitors can click into `/register` and hit a closed-categories state (**verified in `Header.tsx:76`**, documented historically as `BUG-FUNC-06`).<br>**Source Files:** `src/components/HomePage.tsx`, `Header.tsx`, `Footer.tsx`, `MobileBottomNav.tsx`, `reunionStatsService.ts`, `governanceSettingsService.ts`.<br>**DB Dependencies:** `system_settings`, `registrations_2027`, `finance_publication_settings`.<br>**External Deps:** Fontshare CSS/fonts, Unsplash fallback media.<br>**Failure Behaviour:** Displays retry governance banner if `rpc_get_public_governance_settings` fails.<br>**Affected Features:** Registration, Donations, Committee, Transparency widgets. |
| **2. Notice Board (`notices`)** | **Purpose:** Publish reunion circulars, schedules, and announcements.<br>**Users:** Public viewers (read); Super Admin / Admin / Moderator (create/update/delete).<br>**Entry Point:** `/notices` (`NoticeBoardPage.tsx`) & Admin tab `notices`.<br>**Actions:** Filter/read bilingual or priority notices.<br>**Business Rules:** Public `SELECT` on active notices; admin CRUD protected by RLS (`current_admin_role()`).<br>**Actual Behaviour:** Reads `public.notices` with local cache fallback (`plscf_reunion_notices_v1`).<br>**Source Files:** `src/components/NoticeBoardPage.tsx`, `AdminDashboard.tsx`, `src/services/store.ts`.<br>**DB Dependencies:** `public.notices`.<br>**External Deps:** None.<br>**Failure Behaviour:** Falls back to initial static/cached notices if Supabase unreachable.<br>**Affected Features:** Homepage notice teaser & header badge. |
| **3. Photo Gallery (`gallery`)** | **Purpose:** Showcase historical campus and committee photos.<br>**Users:** Public (view); Super Admin / Admin (manage).<br>**Entry Point:** `/gallery` (`GalleryPage.tsx`) & Admin tab `galleryManagement`.<br>**Actions:** Browse categorized gallery items.<br>**Business Rules:** Reads/manages persisted gallery rows (`20270329_gallery_media_table.sql`).<br>**Actual Behaviour:** Fully operational gallery viewer & Admin upload/URL management.<br>**Source Files:** `src/components/GalleryPage.tsx`, `AdminDashboard.tsx`, `src/services/galleryService.ts` (if present) / `supabase.ts`.<br>**DB Dependencies:** `public.gallery_media`.<br>**External Deps:** External Unsplash or Supabase Storage image URLs allowed by CSP.<br>**Failure Behaviour:** Gracefully displays placeholder/fallback cards if media fails.<br>**Affected Features:** Homepage gallery preview. |
| **4. About, Contact & Public Inquiry Desk (`about`)** | **Purpose:** Present school history, reunion objectives, secretariat helpline, and public inquiry submission form.<br>**Users:** Public visitors (view/inquire); Super Admin (edit CMS & review/resolve inquiries).<br>**Entry Point:** `/about` or `/contact` (`AboutContactPage.tsx`) & Admin tab `aboutContactManagement`.<br>**Actions:** Read bilingual history/contact info; submit name, mobile/email, subject, message inquiry (if `show_inquiry_form = true`).<br>**Business Rules:** Single CMS singleton row (`about_contact_content`); inquiries stored with status `'NEW' | 'REVIEWED' | 'RESOLVED' | 'ARCHIVED'`.<br>**Actual Behaviour:** Realtime/cached sync via `AboutContactService` (`plscf_about_contact_content_v1`); draft inquiry/contact data kept in browser storage.<br>**Source Files:** `src/components/AboutContactPage.tsx`, `src/services/aboutContactService.ts`, `src/components/admin/AboutContactManagementTab.tsx` (inferred under admin components; wired in `AdminDashboard.tsx:2208`).<br>**DB Dependencies:** `public.about_contact_content`, `public.inquiries` (`20270121`, `20270308`).<br>**External Deps:** None (inquiries are **not** emailed automatically; stored in DB only).<br>**Failure Behaviour:** Shows default hardcoded institutional text if `about_contact_content` fetch fails.<br>**Affected Features:** Header/Footer helpline text, Inquiry queue. |
| **5. Organizing Committee Directory** | **Purpose:** Display Chief Patron, Advisors, Main Committee, and Sub-Committees publicly while hiding private contact details unless allowed.<br>**Users:** Public (read directory); Super Admin (CRUD + bulk CSV import + visibility settings).<br>**Entry Point:** Homepage section / Committee views (`CommitteeSection`, `CommitteeManagementTab`).<br>**Actions:** Browse groups/sub-committees; Super Admin adds/edits members or imports UTF-8 CSV.<br>**Business Rules:** Uses hierarchical FK `organizing_sub_committees -> organizing_committees` (`20270518`); `rpc_get_public_committee_directory()` strips phone/email when private.<br>**Actual Behaviour:** Works cleanly, though residual `organizing_committee_settings_select_all` policy and unrevoked table grants on `organizing_committee_settings` exist (`SEC-16`).<br>**Source Files:** `src/services/committeeService.ts`, `src/utils/committeeCsv.ts`, `src/components/admin/` committee components.<br>**DB Dependencies:** `organizing_committees`, `organizing_sub_committees`, `organizing_committee_members`, `organizing_committee_settings`, view `organizing_committee_members_public`, storage bucket `committee-photos`.<br>**External Deps:** Supabase Storage public URLs.<br>**Failure Behaviour:** Falls back to cached committee state (`plscf_committee_*_v1`).<br>**Affected Features:** Homepage organizing committee showcase. |
| **6. International Payment Guidance Page (`international-payment`)** | **Purpose:** Guide overseas diaspora alumni/donors who cannot use Bangladeshi mobile wallets/PayStation directly on manual remittance / bank instructions and verification proof upload or coordination.<br>**Users:** International alumni/donors (view); Super Admin (configure bank/contact details).<br>**Entry Point:** `/international-payment` (`InternationalPaymentPage.tsx`) & Admin tab `internationalPaymentManagement`.<br>**Actions:** View bank account / SWIFT / routing details, copy account info, follow remittance instructions.<br>**Business Rules:** `[IMPLEMENTED]` Displays configured remittance instructions; does **not** invoke PayStation checkout and notably `DonationPage.tsx:837` navigates here even if `donationOpen === false` (`BUG-FUNC-04` documented partially resolved on BD flow min limit, CTA still independent).<br>**Source Files:** `src/components/InternationalPaymentPage.tsx`, `src/services/internationalPaymentService.ts`.<br>**DB Dependencies:** `system_settings` / international payment keys.<br>**External Deps:** None.<br>**Failure Behaviour:** Renders seeded default details if DB settings unavailable.<br>**Affected Features:** Donations CTA, Venue manual bank verification workflow. |

### 3.2 Registration, ID Cards, Donations & Sponsorship Modules

| Feature | Summary & Technical Profile |
| :--- | :--- |
| **7. Online Alumni Registration** | **Purpose:** Self-service registration for former students (`category = 'former'`).<br>**Users:** Anonymous public alumni.<br>**Entry Point:** `/register`, `/register/alumni` (`RegistrationPage.tsx`).<br>**Actions:** Fill personal details, SSC/HSC passing batch (`1962–2025`), last class attended, T-shirt size, portrait upload/camera capture, optional eligible parent add-on, optional donation, proceed to PayStation.<br>**Business Rules:** Valid BD mobile (`01[3-9]xxxxxxxx`), mandatory photo compressed ≤ 200 KB (`imageCompressor.ts` + `fileValidation.ts`), configured alumni fee + dynamic `parentFee` + optional donation (`minDonation` >= 200 if `donationOpen`) + **2% PayStation gateway charge**.<br>**Actual Behaviour:** Auto-saves form draft (`plscf_registration_draft`), initiates payment via `PayStationService` -> `verify-payment(initiate-payment)`. **Note:** Eligibility ranges (`1962–2025` batch, female guardian eligibility) are enforced in frontend JS (`rules.ts`) and partially checked in `registrationPayload.ts`, but SQL promotion relies on `verify-payment` validation (`BUG-FUNC-09` context).<br>**Source Files:** `src/components/RegistrationPage.tsx`, `src/utils/rules.ts`, `src/services/paystation.ts`, `supabase/functions/verify-payment/initiationHandler.ts`, `registrationPayload.ts`, `feeValidation.ts`.<br>**DB Dependencies:** `system_settings`, `pending_orders`, `registrations_2027`, `guardian_registrations_2027`, `card_serial_registry`.<br>**External Deps:** PayStation gateway, Supabase Storage `student-photos`.<br>**Failure Behaviour:** Preserves form in `plscf_registration_draft` and opens recovery banner if browser interrupted.<br>**Affected Features:** Payment recovery, Ticket lookup, ID card generation, Finance totals. |
| **8. Online Current Student Registration** | **Purpose:** Self-service registration for active students (`category = 'current'`, Class `6–12` or institutional pre-roll).<br>**Users:** Anonymous current students.<br>**Entry Point:** `/register/current` (`RegistrationPage.tsx`).<br>**Actions:** Enter institutional `student_id` to verify roster (`StudentIdService` -> `rpc_verify_student_id`), upload/capture photo, optional parent pass, pay online.<br>**Business Rules:** `Student ID` must exist in `current_student_ids`, have `status = 'ACTIVE'`, and not already be `'USED'`/`'ALREADY_USED'` or paid. Upon initiating checkout, UI calls `rpc_reserve_student_id(id, 15)` for a 15-minute soft lock.<br>**Actual Behaviour:** Pre-populates/verifies student name & class via `rpc_verify_student_id` (exposes student name/class anonymously: `SEC-19`) and reserves ID unauthenticated via `rpc_reserve_student_id` (`SEC-26`). Released on modal close or finalized to `'USED'` when payment promotes.<br>**Source Files:** `RegistrationPage.tsx`, `src/services/studentIdStore.ts`, `supabase/migrations/20270310`, `20270404`, `20270607`.<br>**DB Dependencies:** `public.current_student_ids`, `registrations_2027`, `pending_orders`.<br>**External Deps:** Same as Alumni.<br>**Failure Behaviour:** Cancelling modal triggers `StudentIdService.releaseReservation()`; expired reservations auto-clear after `reservation_expires_at`.<br>**Affected Features:** Student ID inventory management (`studentIds` tab). |
| **9. Guardian / Parent Pass Registration** | **Purpose:** Allow eligible registrants to enroll 1 accompanying parent/guardian, or enroll an independent manual guardian pass linked to an already-registered student.<br>**Users:** Online registrants (`hasParent`), Venue Registration Desk operators (`category = 'guardian'`).<br>**Entry Point:** Toggle inside `RegistrationPage.tsx` OR Guardian Mode inside `ManualRegistrationTab.tsx`.<br>**Actions:** Enter guardian name, relation (`father`, `mother`, `sister`, `husband` in online payload; customizable in desk), age, guardian mobile, guardian photo.<br>**Business Rules (`rules.ts:isGuardianEligible`):** Eligible ONLY for **female** alumni/current students AND **male current students strictly below Class 6** (`Play`–`Class 5`, `isStudentBelowClass6`). Online guardian pass adds `feeSettings.parentFee` (fallback `500` BDT in `rules.ts:369`, though `PaymentModal.tsx:79` falls back to `1500` if undefined). Venue desk can attach a Guardian pass to an existing student (`rpc_lookup_student_for_manual_guardian`) with customizable principal (`min 1` BDT) while blocking duplicate active guardian per student.<br>**Actual Behaviour:** Online promotion (`20270607`) inserts BOTH `registrations_2027` (with legacy `has_parent = true`, `parent_*` cols) AND a separate row in `public.guardian_registrations_2027` with independent canonical ID (`PLSCF-2027-G...`), `P-` prefixed 6-char QR token (`qr_token`), and dedicated 5-digit `card_serial_number` (`trg_guardian_registrations_2027_card_serial`).<br>**Source Files:** `src/utils/rules.ts`, `src/utils/guardianBookingsView.ts`, `ManualRegistrationTab.tsx`, `20270330`, `20270603`, `20270605`, `20270607`.<br>**DB Dependencies:** `registrations_2027`, `guardian_registrations_2027`, `manual_registrations`, `card_serial_registry`.<br>**External Deps:** PayStation when paid online.<br>**Failure Behaviour:** Duplicate guardian registration for same student is rejected at lookup/creation/approval stages.<br>**Affected Features:** Guardian ID Card template, Parent Pass QR verification (`/verify-parent-pass`), All Bookings nested guardian rows, Central Finance totals. |
| **10. Venue Desk Manual Registration & Dual Approval** | **Purpose:** Campus helpdesk enrollment for cash/manual bKash/manual Bank Transfer/PayStation walk-in attendees (`former`, `current`, or linked `guardian`).<br>**Users:** `super_admin`, `admin`, `registration_officer` (create); `super_admin`, `finance_manager` (approve/reject).<br>**Entry Point:** Admin tab `manualRegistration` & `manualApproval` (`ManualRegistrationTab.tsx`, `ManualApprovalTab.tsx`).<br>**Actions:** Enter participant details + custom principal fee (`>= 1` BDT; bypasses standard online tier fee), choose `Cash`, `bKash`, `Bank Transfer`, or `PayStation Online` (`manual_venue`), save to staging (`rpc_create_manual_registration`); finance/super admin later approves/rejects registration & financial status independently.<br>**Business Rules:** Isolated in `public.manual_registrations` until `registration_approval_status = 'approved'`. QR tokens remain non-valid for event scanners until **BOTH** registration AND financial approvals pass (with PayStation `manual_venue` auto-promoting payment upon gateway confirmation).<br>**Actual Behaviour:** **Crucial Recent Evolution:** Earlier Dec 2026 audit (`VENUE_REGISTRATION_CENTRAL_FINANCE_INTEGRATION_AUDIT.md`) flagged that manual Cash was invisible to Central Finance. **Migrations `20270603` + `20270605` remediated this** via `fn_post_manual_financial_to_central_finance()`, which now tags `MANUAL_CASH`, `MANUAL_BKASH`, `MANUAL_BANK` and automatically inserts Cash into `finance_hand_cash_collections` (`HCS-*`) & `finance_cash_transactions`, plus `rpc_finance_apply_manual_reconciliation()` (`20270604`) for historical backlog.<br>**Source Files:** `src/components/admin/manual/ManualRegistrationTab.tsx`, `ManualApprovalTab.tsx`, `src/services/manualRegistrationService.ts`, `20270309`, `20270603`, `20270604`, `20270605`.<br>**DB Dependencies:** `manual_registrations`, `manual_registration_audit_logs`, `registrations_2027`, `guardian_registrations_2027`, `finance_hand_cash_collections`, `finance_cash_transactions`, `financial_transactions`.<br>**External Deps:** Optional PayStation (`order_type = 'manual_venue'`).<br>**Failure Behaviour:** Fail-closed persistence (rejects creation if RPC fails — no phantom local-only success). Client-side legacy `approveRegistration()` (`manualRegistrationService.ts:796`) was noted in earlier audit docs for setting `paymentStatus = 'paid'` locally, whereas SQL `rpc_approve_manual_registration` separates payment vs registration state.<br>**Affected Features:** All Bookings (shows pending & approved), ID Card Engine, Gate/Food Scanners, Central Finance cash/bank/gateway buckets. |
| **11. Online Payment, Recovery & Reconciliation (`PayStation`)** | **Purpose:** Authoritative gateway checkout, browser-return verification, IPN webhook confirmation, pending booking recovery, and background cron reconciliation.<br>**Users:** Public registrants/donors; Super Admin (`PendingPaymentsPanel`).<br>**Entry Point:** `PaymentModal.tsx`, `DonationPage.tsx`, `PaymentRecoveryBanner.tsx`, `AdminDashboard` Pending Payments.<br>**Actions:** Initiate PayStation payment, pay on external hosted checkout, return via callback URL, recover interrupted orders, inspect/reconcile/soft-delete pending orders in admin.<br>**Business Rules:** Server-side fee calculation (`feeValidation.ts`), origin allowlist callback URLs (`callbackUrl.ts`), sandbox vs production environment isolation (`isCrossEnvironmentOrder`), fail-closed `PAYSTATION_ALLOW_PAYMENT_FINALIZATION === 'true'`, explicit or order-bound currency check (`currencyStrategy.ts`).<br>**Actual Behaviour:** All 6 actions live inside `supabase/functions/verify-payment/index.ts`. Secondary helper actions (`transaction-status-v1/v2`, `check-recovery-status`, `record-payment-outcome`) lack JWT or recovery HMAC binding (`SEC-09`, `SEC-28`), and `limit(20)` scan in `check-recovery-status` truncates supersession detection (`SEC-31`). Background `pg_cron` (`20270502`) invokes `reconcile-pending-orders` every cycle over 48h window.<br>**Source Files:** `src/services/paystation.ts`, `pendingBookingService.ts`, `PaymentModal.tsx`, `PaymentRecoveryBanner.tsx`, `PendingPaymentsPanel.tsx`, `supabase/functions/verify-payment/*`.<br>**DB Dependencies:** `pending_orders`, `registrations_2027`, `guardian_registrations_2027`, `donations`, `donations_2027`, `payment_transactions`, `ipn_logs`, `financial_ledger`.<br>**External Deps:** PayStation `/initiate-payment`, `/transaction-status`, `/v2/transaction-status`.<br>**Failure Behaviour:** On return/timeout, saves diagnostic outcome (`record-payment-outcome`); `PaymentRecoveryBanner` checks status on reload.<br>**Affected Features:** Registrations, Donations, Hand Cash linking, Financial dashboards. |
| **12. Offline / Hand Cash Collections (`HCS-*`)** | **Purpose:** Allow Super Admin to record offline cash registrations or donations directly in Central Finance or settle an unpaid online pending registration in Cash.<br>**Users:** `super_admin` only.<br>**Entry Point:** `+ Hand Cash` modal inside `CentralFinanceTab` (`FinanceHandCashModal.tsx`).<br>**Actions:** Preview via `rpc_finance_preview_hand_cash`, submit via `rpc_finance_record_hand_cash`; link to existing unpaid registration or create new paid cash registration/donation.<br>**Business Rules:** Zero gateway fee (`gateway_charge = 0`); blocks linking if registration already marked `paid`; allocates `HCS-00001+` receipt code and writes both `finance_hand_cash_collections` (`gateway_provider = 'HAND_CASH'`) and `finance_cash_transactions` (`CASH_RECEIVED`).<br>**Actual Behaviour:** Fully functional and immediately reflected in Central Finance `Available Cash Balance` and `Offline Registration` / `Offline Donation`.<br>**Source Files:** `FinanceHandCashModal.tsx` (under `src/components/admin/finance/`), `src/services/centralFinanceService.ts`, `20270514030000`, `20270515010000`.<br>**DB Dependencies:** `finance_hand_cash_collections`, `finance_cash_transactions`, `registrations_2027`, `donations`.<br>**External Deps:** None.<br>**Failure Behaviour:** Transactional rollback on duplicate student ID / already paid target.<br>**Affected Features:** Cash Balance, Public Transparency, Donor Hall of Fame. |
| **13. Donations, Hall of Fame & Personal History** | **Purpose:** Collect standalone online/cash donations, display Top 10 donor Hall of Fame (`aggregateTopDonors`), display public donor list with phone masking (`FinancialService`), generate Thank You Cards (`ThankYouCardModal`), and verify personal cumulative donation history.<br>**Users:** Public donors; Super Admin / Finance Manager / Admin.<br>**Entry Point:** `/donate` (`DonationPage.tsx`) & Ticket Lookup modal (for Thank You card by Donation ID/Token) & Financial Transparency personal history search.<br>**Actions:** Choose preset/custom amount (`minDonation` >= 200 BDT in `DonationPage.tsx:394` & `20270413`, max `50000`), pay online via PayStation or search Hall of Fame / personal history.<br>**Business Rules:** Same-person donations with matching registration/mobile aggregate in Hall of Fame (`aggregateTopDonors`); `hideDonationAmounts` setting masks exact amounts publicly; `record-donation` validates via PayStation.<br>**Actual Behaviour:** Operational, though `rpc_verify_personal_donation_history` accepts an unrate-limited 4-digit phone suffix (`SEC-20`), `record-donation` skips binding checks when `invoice_number` is omitted (`SEC-09`), and Donation CTA link to `/international-payment` omits `isDonationOpen` guard.<br>**Source Files:** `src/components/DonationPage.tsx`, `ThankYouCardModal.tsx`, `FinancialTransparencyDashboard.tsx`, `src/services/financialService.ts`, `20270110`, `20270123`, `2027040202`, `20270413`, `2027051501`.<br>**DB Dependencies:** `donations` (canonical), `donations_2027` (synced via trigger `trg_sync_donations_2027_to_canonical`), `donations_2026` (legacy), `pending_orders`.<br>**External Deps:** PayStation.<br>**Failure Behaviour:** Preserves donation intent in `plscf_pending_payment_session` + `plscf_returned_donation_invoice` across redirect.<br>**Affected Features:** Central Finance `Online Donation` & `Offline Donation`, Homepage Transparency widget. |
| **14. Sponsorship Module `[LEGACY / DROPPED — PARTIAL PLACEHOLDER]`** | **Purpose:** Track institutional or corporate sponsors and tier packages.<br>**Users:** N/A (currently no active UI workflow).<br>**Entry Point:** None in active navigation.<br>**Business Rules & Actual Behaviour:** Legacy `public.rms_sponsors` table (`TITLE_SPONSOR`, `PLATINUM`, etc., created in `20270101` & sub-committee `'sponsorship-partnership'` in `20270122`) was **explicitly dropped** in `20270301000000_remove_rms_and_committee_tables.sql` (`DROP TABLE IF EXISTS public.rms_sponsors CASCADE`). Today, only a **hardcoded zero placeholder** (`patronSponsorship: 0` in `src/types/centralFinance.ts:1056`, `officialFinancialReport.ts:543`, `20270524`, `20270605`) and advisory copy in `BudgetManagementTab.tsx:578` remain. Verified obsolete table `docs/WEBSITE_MASTER_BLUEPRINT_COMPLETE.md` still references dropped `rms_*` schemas.<br>**Source Files:** `src/types/centralFinance.ts`, `src/utils/officialFinancialReport.ts`, `20270301000000`.<br>**DB Dependencies:** None active (`rms_sponsors` dropped; `'sponsor'` check value remains dormant in legacy `financial_transactions`).<br>**Affected Features:** Official Financial Report line item #4 always reports `0` until sponsored funds are logged as Donations/Other Cash Income or a new module is built. |

### 3.3 Ticketing, Global Card Serials, QR & Event Operations Modules

| Feature | Summary & Technical Profile |
| :--- | :--- |
| **15. Digital Ticket Delivery, Lookup & Photo Management** | **Purpose:** Issue digital tickets immediately post-payment and allow public ticket retrieval by Registration ID / 6-char QR Token / Mobile Number, plus admin attendee editing and photo updates.<br>**Users:** Public attendees (lookup & print/download); `super_admin`, `admin`, `moderator`, `registration_officer`.<br>**Entry Point:** `TicketView.tsx`, `/find-ticket` (`TicketLookupModal.tsx`), `/ticket/:id`, `/verify-parent-pass`, Admin tabs `tickets`, `allBookings`.<br>**Actions:** View ticket/ID badge, print pass, scan QR URL deep link, edit attendee in `AdminEditAttendeeModal`, swap photo (`AdminStudentPhotoModal`).<br>**Business Rules:** Female attendees' mobile numbers are masked (`*******1234`) in public/ID views; pending manual tickets display big unverified warning banners until approved (`TicketView.tsx:100-145`).<br>**Actual Behaviour:** `SupabaseService.lookupVerifiedTicket()` prefers Edge Function `secure-ticket-lookup` (strict 11-digit phone + ID match + rate limit), **but falls back** to PostgREST `rpc_lookup_ticket()`, which was regressed in `20270521` to permit unauthenticated ID-only lookups, 6-digit suffix matches, unpaid rows, unmasked male numbers, and `qr_token` leaks (`SEC-17`). Deep links (`App.tsx:450-545`) resolve student/guardian passes including `lastClassAttended`.<br>**Source Files:** `TicketView.tsx`, `TicketLookupModal.tsx`, `AdminEditAttendeeModal.tsx`, `AdminStudentPhotoModal.tsx`, `studentPhotoStorageService.ts`, `supabase.ts`, `tokenGenerator.ts`, `secure-ticket-lookup/index.ts`, `20270521`, `20270608`.<br>**DB Dependencies:** `registrations_2027`, `guardian_registrations_2027`, `manual_registrations`, `card_serial_registry`, `ticket_lookup_rate_limits`, storage `student-photos`.<br>**External Deps:** None.<br>**Failure Behaviour:** Deep link failure redirects cleanly to `/find-ticket`.<br>**Affected Features:** All scanners, ID Card generator, Souvenir lookup auto-fill. |
| **16. Global 5-Digit Card Serial Engine & ID Card Studio** | **Purpose:** Assign permanent sequential 5-digit serial numbers (`00450`–`99999`) across Current Student, Alumni, Guardian, and Guest cards, and manufacture print-ready SVG/PDF/ZIP ID cards (Individual, A4 9-up sheets, Front+Back duplex) up to thousands of cards at scale.<br>**Users:** `super_admin`, `admin`, `moderator`, `registration_officer`, ID card staff (`id_card_staff_accounts`); public users download own card in `TicketView`.<br>**Entry Point:** `TicketView.tsx` (single download), Admin tab `idCardManagement` (`StudentIdCardManagement`), Export Settings (`20270601`).<br>**Actions:** Filter cards, validate serials/photos/QRs before export, render SVG/PNG/PDF or bundled ZIP (`Category ZIP`, `Batch ZIP`, `Bundle ZIP`), configure A4 layout presets.<br>**Business Rules:** `card_serial_counter` allocates gap-resistant monotonic integers (`450..99999`) via row locks (`FOR UPDATE`) and triggers (`20270519`); deletion marks serial `CANCELLED` without recycling; Guest cards use `escapeXml()`, whereas **Staff cards (`staffCardTemplate.ts`) do not** (`SEC-05`).<br>**Actual Behaviour:** Verified in `npm test` (batch PDF/ZIP export of 2,500 cards & 5-digit serials passing). Tracks `id_card_download_jobs` & `id_card_download_logs`.<br>**Source Files:** `src/services/idCardStore.ts`, `src/utils/cardSerial.ts`, `idCardTemplateAssets.ts`, `studentIdCardGenerator.ts`, `parentIdCardGenerator.ts`, `20270519`, `20270601`.<br>**DB Dependencies:** `card_serial_counter`, `card_serial_registry`, `student_id_cards`, `id_card_download_jobs`, `id_card_download_logs`, `id_card_export_settings`, `batch_id_card_collections`.<br>**External Deps:** `jspdf`, `jszip`, `qrcode` client-side.<br>**Failure Behaviour:** Pre-export validator aborts with explicit missing serial/photo/QR error report.<br>**Affected Features:** Registration triggers, Ticket rendering, Guest Cards, Custom Reports. |
| **17. Event Entry, Food, Dress & Multi-Station Scanners** | **Purpose:** Real-time campus verification of QR passes / IDs at Main Gates, Meal Pavilions (Breakfast, Lunch, Dinner), Kit/T-Shirt booths, and Multi-Station Helpdesk.<br>**Users:** `SUPER_ADMIN`, `GATE_STAFF`, `BREAKFAST_STAFF`, `LUNCH_STAFF`, `DINNER_STAFF`, `DRESS_STAFF` (`ScannerPortal`), plus `super_admin`/`admin` in `AdminDashboard` (`gateManagement`, `tshirts`, `mealControl`).<br>**Entry Point:** `/scanner/:module` (`ScannerPortal.tsx`), `GateScannerModule.tsx`, `FoodScannerModule.tsx`, `DressScannerModule.tsx`, `MultiStationDesk.tsx`.<br>**Actions:** Scan camera QR or type ID/token (`verifyStudentTicket`), confirm gate CHECK_IN/CHECK_OUT, mark Breakfast/Lunch/Dinner served, mark T-Shirt collected, inspect live scan logs.<br>**Business Rules:** Department RBAC (`hasDepartmentPermission` + SQL `verify_student_token_for_department`); meal counters enforce live Admin-controlled open/close & Asia/Dhaka schedule windows (`meal_scanner_controls`, `check_meal_scanner_active`); atomic single-claim duplicate prevention on food/dress; unapproved/unpaid tickets blocked; information minimization redacts phone/email from scanner payload.<br>**Actual Behaviour:** `verifyStudentTicket` calls `rpc_verify_student_qr` (first) or `verify-student-id` Edge Function. **Two security gaps remain:** legacy `rpc_verify_and_approve_service` (`SEC-08`) still trusts caller-supplied `p_staff_id` without checking `auth.uid()`, and `rpc_verify_student_qr` (`SEC-19`) can be invoked by `anon` without token when passing student ID.<br>**Source Files:** `ScannerPortal.tsx`, `GateScannerModule.tsx`, `FoodScannerModule.tsx`, `DressScannerModule.tsx`, `MultiStationDesk.tsx`, `MealTimeScannerControlPanel.tsx`, `src/services/eventStore.ts`, `mealControlService.ts`, `verify-student-id/index.ts`, `20270322`, `2027051402`, `20270519`.<br>**DB Dependencies:** `staff_accounts`, `gate_events`, `food_distributions`, `dress_distributions`, `scanner_logs`, `meal_scanner_controls`, `registrations_2027`, `guardian_registrations_2027`.<br>**External Deps:** `jsqr` camera video feed.<br>**Failure Behaviour:** Falls back to offline cache/local logs if DB drops; `MealControlService` syncs via BroadcastChannel + DB polling.<br>**Affected Features:** All Bookings badges, Daily Analytics, Custom Reports. |
| **18. Guest Card & Staff Card Entitlement Systems** | **Purpose:** Generate, issue, activate at gate, and track meal claims for non-registrant VIP Guests (`GST-*`) and operational Staff Duty Cards (`STF-*`).<br>**Users:** `super_admin`, `admin` (`guestManagement` — Guest only; `staffCardManagement` — Super Admin only), Gate/Food scanner staff.<br>**Entry Point:** Admin tabs `guestManagement` & `staffCardManagement`; Guest/Staff tabs inside scanners.<br>**Actions:** Create numbered card batches (`guest_card_batches`, `staff_card_batches`), export SVG/PDF cards, activate on gate arrival, record food pickup, revoke lost cards.<br>**Business Rules:** Guest cards integrate into the global 5-digit `card_serial_registry` (`00450..99999`); Staff cards track independent staff activations/meals; revoked or inactive cards rejected at scanners.<br>**Actual Behaviour:** Fully operational. Guest cards escape SVG XML (`guestCardTemplate.ts`), whereas **Staff card SVG export misses XML escaping** (`SEC-05`), and both services concatenate PostgREST `.or()` strings (`SEC-01`) + `Math.random()` tokens (`SEC-29`).<br>**Source Files:** `src/services/guestService.ts`, `src/services/staffCardService.ts`, `src/utils/guestCardTemplate.ts`, `staffCardTemplate.ts`, `StaffCardManagementTab.tsx`, `20270304`, `20270307`, `20270519`.<br>**DB Dependencies:** `guest_card_batches`, `guest_cards`, `guest_gate_activations`, `guest_food_collections`, `staff_card_batches`, `staff_cards`, `staff_card_activations`, `staff_food_collections`.<br>**External Deps:** `jspdf`, `qrcode`.<br>**Failure Behaviour:** Atomic RPC duplicate blocks prevent double meal issuance.<br>**Affected Features:** Global `card_serial_registry` counter, Scanner statistics. |

### 3.4 Financial, Editorial, Governance & Administrative Modules

| Feature | Summary & Technical Profile |
| :--- | :--- |
| **19. Central Finance & Expenses Treasury (`centralFinance`)** | **Purpose:** Sovereign accounting system managing cash/bank balances, gateway settlements, cash<->bank internal transfers, categorized expenses with receipt proof & multi-stage approval, personal advance reimbursements, traceable adjustments (`ADJ-*`), sync modes (`AUTO_SYNC`/`MANUAL_ADJUSTMENT`/`HYBRID`), bilingual official 16-section PDF reports, and Homepage Transparency publication.<br>**Users:** `super_admin` ONLY.<br>**Entry Point:** Admin tab `centralFinance` (`CentralFinanceTab` + components under `src/components/admin/finance/`).<br>**Actions:** Record expenses, upload receipts (`finance-documents` private bucket), verify/approve/void/delete expenses, record Bank Settlements (`STL-*`), Hand Cash (`HCS-*`), Internal Transfers, Reimbursements, Adjustments, preview transaction balance impacts (`rpc_finance_preview_tx_mutation`), reconcile historical manual venue finances (`20270604`), download 16-part PDF/CSV official reports, schedule public visibility windows (`Asia/Dhaka`).<br>**Business Rules:** Strict state graph (`DRAFT -> SUBMITTED -> PENDING_VERIFICATION -> VERIFIED -> APPROVED -> VOIDED/DELETED`), mandatory document or ≥ 5-char missing receipt reason before verification/approval, duplicate expense flagging, balance floor guards, immutable `finance_audit_logs` & `finance_approval_history`, online payment refund protection (`AUTHORIZED_REFUND` blocked if bank-settled).<br>**Actual Behaviour:** Reconciled with Venue Desk in `20270603`–`20270606` (fixes earlier Dec 2026 audit gaps by reading `v_finance_authoritative_reg_collections` & `fn_post_manual_financial_to_central_finance`), **but** introduced `SEC-18` (view `v_finance_authoritative_reg_collections` lacks `security_invoker = true`) and `SEC-13` (`finance-documents` `*.vercel.app` wildcard CORS).<br>**Source Files:** `src/services/centralFinanceService.ts`, `centralFinanceReportService.ts`, `src/utils/centralFinanceRules.ts`, `officialFinancialReport.ts`, `src/types/centralFinance.ts`, `supabase/functions/finance-documents/index.ts`, `20270513`–`20270606`.<br>**DB Dependencies:** `finance_*` (16 tables + sequences + view `v_finance_authoritative_reg_collections`), `registrations_2027`, `guardian_registrations_2027`, `manual_registrations`, `donations`, bucket `finance-documents`.<br>**External Deps:** Edge Function `finance-documents`.<br>**Failure Behaviour:** Impact preview RPC blocks unsafe negative balances before committing mutations.<br>**Affected Features:** Homepage Public Financial Transparency dashboard & Category Expense modal, Revenue Reconciliation Bridge. |
| **20. Legacy Financial Management (`finances`) & Scanner Cash (`StaffFinanceModule`)** | **Purpose:** Earlier department budget allocation, staff advances/expenses, and venue cash desk interface accessible to `finance_manager`, `FINANCE_STAFF`, and `super_admin`.<br>**Users:** `finance_manager` (`finances`, `payments`, `donations`, `manualApproval`), `FINANCE_STAFF` (`StaffFinanceModule` in `/scanner`), `super_admin`.<br>**Entry Point:** Admin tab `finances` (`BudgetManagementTab.tsx` / inline Finance tabs) and `/scanner` `staff_finance`.<br>**Actions:** Allocate sub-committee budgets (`central_budget`, `staff_allocations`), approve scanner staff expense claims (`staff_expenses`), review `financial_ledger` / `expenses` / PayStation `payments`.<br>**Business Rules & Actual Behaviour:** Coexists alongside Central Finance! `AdminDashboard.tsx` & `BudgetManagementTab.tsx` track older `expenses`/`financial_ledger`/`central_budget`/`staff_allocations` tables separately from `finance_*`, while `StaffFinanceModule` syncs `FINANCE_STAFF` allowances/expenses scoped via `assigned_manager_id`. Exports in `FinancialService.generateFinancialReportCsv()` miss formula neutralization (`SEC-07`).<br>**Source Files:** `src/components/StaffFinanceModule.tsx`, `BudgetManagementTab.tsx`, `AdminDashboard.tsx`, `eventStore.ts`, `financialService.ts`.<br>**DB Dependencies:** `central_budget`, `staff_allocations`, `staff_expenses`, `financial_ledger`, `expenses`, `expense_categories`, `payment_transactions`.<br>**External Deps:** None.<br>**Failure Behaviour:** Falls back to `localStorage` event cache (`plscf_event_*_v2`).<br>**Affected Features:** Finance Manager workflows (`finance_manager` cannot open `centralFinance`, so relies on `finances` + `manualApproval` + `payments` + `donations`!). |
| **21. Digital Souvenir Platform (`souvenir`)** | **Purpose:** End-to-end digital literary magazine system: interactive page-flip reader, public article/memory/media submission, contributor tracking/editing via private token, multi-role editorial moderation, chapter/page layout studio, PDF/export jobs, reading progress memory, and Super Admin publication control.<br>**Users:** Public readers & contributors; 5 Souvenir Staff Roles (`teacher_reviewer`, `teacher_editor`, `student_editor`, `student_reviewer`, `read_only_viewer` via `/souvenir/staff-login`); `super_admin` (`souvenirManagement` tab).<br>**Entry Point:** `/souvenir`, `/souvenir/write-your-memories`, `/souvenir/staff-login`, `/souvenir/staff`, Admin tab `souvenirManagement`.<br>**Actions:** Flip 3D pages (turn.js + jQuery), change typography/reader settings, search eligible registration to auto-fill profile (`lookup_registration`), solve optional CAPTCHA & upload images/audio/docs (`create_signed_upload`), submit/revise memory (`submit_contribution`), staff review/edit/approve/assign pages, Super Admin manage staff/roles/chapters/editions.<br>**Business Rules:** Feature flags & media policy stored in `souvenir_settings`; edition lifecycle (`draft`/`published` versions); idempotency key prevents duplicate submission; 30m CAPTCHA challenge (`require_captcha_challenge`, **disabled by migration `20270522`**); role & per-staff permission matrix (`souvenir_roles`, `souvenir_permissions`).<br>**Actual Behaviour:** Most complex self-contained subsystem (`19` database tables, `2,130`-line `souvenirService.ts`, `1,667`-line `souvenir-api`). Known vulnerabilities: `SEC-01` (`.or()` injection in `staff_login`), `SEC-06` (regex server HTML strip & preview tags), `SEC-10` (replayable CAPTCHA, spoofable XFF rate limits, `serviceKey` typo), `SEC-24` (unauth `reg:`/`staff:` reading-progress IDOR), `SEC-27` (signed upload URL without CAPTCHA), `SEC-30` (2012 turn.js + jQuery 3.6.0).<br>**Source Files:** `SouvenirPage.tsx`, `src/components/souvenir/*`, `src/components/admin/souvenir/*`, `src/services/souvenirService.ts`, `src/utils/souvenirMedia.ts`, `supabase/functions/souvenir-api/index.ts`, `20270508`–`20270512`, `20270522`.<br>**DB Dependencies:** `souvenir_*` (`19` tables) + `4` private buckets + `souvenir-cover-assets` public bucket.<br>**External Deps:** `dompurify`, `turn.js`, `jquery.min.js`.<br>**Failure Behaviour:** Offline reader drafts persist in `localStorage` (`souvenirService` + DB `souvenir_drafts`).<br>**Affected Features:** Notification center (`souvenir_notifications`), Storage metrics, Audit logs. |
| **22. Analytics, Reporting, Audit Trail & System Tools** | **Purpose:** Operational intelligence, custom dynamic reporting, unified security auditing, user access lifecycle, website governance, and database quota monitoring.<br>**Users:** Primarily `super_admin` (`auditHistory`, `feeSettings`, `userAccessManagement`, `staffManagement`, `supabaseLimits`); `admin`/`finance_manager` share `dailyAnalytics` & `reports`.<br>**Entry Point:** Admin tabs `masterOverview`, `dailyAnalytics`, `reports`, `userAccessManagement`, `staffManagement`, `auditHistory`, `feeSettings`, `supabaseLimits`.<br>**Actions:** View KPI dashboards (`MasterEventOverview`, `DailyAnalyticsTab`); build filtered custom reports (`customReportService.ts`) and export CSV/Excel; create/suspend/reset passwords/assign managers for Admins & Scanner Staff (`UserAccessManagementTab`); toggle global/category registration & donation open switches, customize public fee/donation amounts, toggle 7 homepage section switches & manual vs live stat overrides (`RegistrationDonationControlPanel`); view unified HMAC-verified/DB audit trails (`AuditHistoryTab`); inspect live Supabase storage/DB capacity usage (`SupabaseLimitsTab`).<br>**Business Rules & Actual Behaviour:** Governance mutations run through `GovernanceSettingsService.patchSettings()` -> `rpc_update_portal_governance_settings()` (resolving earlier `BUG-CRIT-01` split-brain). User passwords enforce ≥ 6 chars (`SEC-11`), Super Admin identity protection trigger (`20270314` immutable lock) blocks self-rotation via `rpc_set_user_password`, audit table INSERT RLS allows authenticated staff forgery (`SEC-25`), and `localStorage` stores staff session JSON (`SEC-22`).<br>**Source Files:** `AdminDashboard.tsx`, `MasterEventOverview.tsx`, `DailyAnalyticsTab.tsx`, `UserAccessManagementTab.tsx`, `StaffManagementTab.tsx`, `AuditHistoryTab.tsx`, `RegistrationDonationControlPanel.tsx`, `SupabaseLimitsTab.tsx`, `customReportService.ts`, `userManagementService.ts`, `admin-audit/index.ts`, `20270202`, `20270305`, `20270314`, `20270316`, `20270322`, `20270411`.<br>**DB Dependencies:** `admin_accounts`, `staff_accounts`, `admin_audit_logs`, `admin_audit_history`, `system_settings`, `manual_registration_audit_logs`, `registrations_2027`, etc.<br>**External Deps:** `admin-audit` Edge Function.<br>**Failure Behaviour:** Offline sync gracefully falls back in `AuditHistoryTab`/`EventStore`; `GovernanceSettingsService` locks public registration if initial settings load fails (fail-closed).<br>**Affected Features:** Virtually every downstream portal module. |
| **23. Notification Systems `[IN-PORTAL SOUVENIR ONLY]`** | **Purpose:** Notify staff members of new public Souvenir submissions or workflow updates.<br>**Users:** Souvenir staff (`SouvenirStaffPortal`).<br>**Entry Point:** Trigger `trg_souvenir_notify_new_sub` (`AFTER INSERT ON souvenir_submissions`) -> `souvenir_notify_on_submission()`, surfaced via `souvenir-api` into `SouvenirStaffPortal`.<br>**Business Rules & Actual Behaviour:** **[IMPLEMENTED]** Database-stored in-app notifications (`public.souvenir_notifications`) scoped strictly to Souvenir editorial staff. **No email (SMTP/Resend), SMS, or Web Push notifications exist** for reunion registrations, payment confirmations, manual approvals, or inquiries.<br>**Source Files:** `src/services/souvenirService.ts`, `supabase/functions/souvenir-api/index.ts`, `20270509000000_souvenir_staff_and_workflow.sql`.<br>**DB Dependencies:** `public.souvenir_notifications`.<br>**External Deps:** None.<br>**Failure Behaviour:** Silent non-blocking notification trigger.<br>**Affected Features:** Souvenir moderation SLA awareness only. |

---

## 4. USER ROLES AND PERMISSION MODEL

### 4.1 Complete Inventory of Verified System Roles
1. **Anonymous Public Visitors (`anon` PostgreSQL role):** Unauthenticated internet visitors browsing the site, checking Student IDs, initiating PayStation checkouts, looking up tickets, viewing published transparency/committee data, or submitting memories/inquiries.
2. **Registered Participants & Guardians (No persistent login):** Alumni, Current Students, and Guardians. They hold zero authenticated Supabase JWT (`anon` role on PostgREST); their identity is proved during checkout by pending invoice/transaction status and post-registration by possessing their Registration/Guardian ID + mobile number (`secure-ticket-lookup`) or physical QR card.
3. **Portal Administrative Roles (`admin_accounts.role`, mapped in `PORTAL_ROLE_CONFIGS`):**
   - `super_admin`: Sovereign access across **all 30** portal tabs (notice: `manualRegistration` tab was omitted from `super_admin.allowedTabs` array in `src/types/index.ts:518-550`? Wait — let's inspect carefully: in `src/types/index.ts:519-549`, `super_admin.allowedTabs` lists `29` tabs including `masterOverview`, `manualApproval`, `centralFinance`, `feeSettings`, `userAccessManagement`, etc., while `AdminDashboard.tsx:1996-2241` injects `isSuperAdminAccount || ...` for sidebar visibility!).
   - `admin`: Operational venue oversight (`13` tabs: `guestManagement`, `allBookings`, `gateManagement`, `manualRegistration`, `studentIds`, `idCardManagement`, `donations`, `tshirts`, `tickets`, `dailyAnalytics`, `notices`, `galleryManagement`, `reports`).
   - `moderator`: Field verification & ticket oversight (`5` tabs: `allBookings`, `tickets`, `idCardManagement`, `notices`, `masterOverview`).
   - `finance_manager`: Treasury & manual financial approval oversight (`6` tabs: `finances`, `payments`, `donations`, `manualApproval`, `dailyAnalytics`, `reports`). Note: intentionally **excludes** `centralFinance`, which is `super_admin`-only!
   - `registration_officer`: Venue walk-in registration & kit issuance (`6` tabs: `manualRegistration`, `allBookings`, `studentIds`, `idCardManagement`, `tshirts`, `tickets`).
4. **Event Scanner & Campus Operations Staff (`staff_accounts.role` -> `EventStaffRole`):**
   - `SUPER_ADMIN` (`ALL_SERVICES` department; full multi-station control)
   - `GATE_STAFF` (`GATE` department; entry/exit + Guest/Staff gate card activation)
   - `BREAKFAST_STAFF` (`BREAKFAST` department; subject to active meal time window)
   - `LUNCH_STAFF` (`LUNCH` department; subject to active meal time window)
   - `DINNER_STAFF` (`DINNER` department; subject to active meal time window)
   - `DRESS_STAFF` (`DRESS` department; T-shirt & souvenir kit distribution)
   - `FINANCE_STAFF` (`FINANCE` department; field cash allowances & expense claims under an `assigned_manager_id`)
5. **Souvenir Editorial Portal Roles (`souvenir_roles`, enforced via `souvenir-api` + `souvenir_role_permissions`):**
   - `teacher_reviewer`, `teacher_editor`, `student_editor`, `student_reviewer`, `read_only_viewer` (plus `super_admin` global override inside `AdminDashboard` / `souvenir_is_super_admin()`).
6. **Legacy ID Card Staff (`id_card_staff_accounts`):** Defined in schema (`20270103`), alongside Super Admin/Admin/Reg Officer export capabilities.

### 4.2 Role-Permission Matrix

Legend: **C** = Create, **R** = Read/View, **U** = Update/Edit, **A** = Approve/Reject, **D** = Delete/Void, **V** = Verify/Scan Service, **E** = Export CSV/PDF/ZIP. (`Self` = scoped to user's own submitted transaction/profile.)

| Functional Domain | Anon / Participant | `super_admin` | `admin` | `moderator` | `finance_manager` | `registration_officer` | Event `*_STAFF` (Dept-Scoped) | Souvenir Staff |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Public Site, Notices, Gallery, Committee** | R | C,R,U,D | C,R,U (`notices`,`gallery`) | R (`notices`) | — | — | — | — |
| **Online Registration & Self Checkout** | C (Self) | R,U,D,E | R,E | R | R (`payments`) | R | V (QR Read) | — |
| **Manual / Venue Desk Enrollment** | — | R,A,D | C,R | — | A (Financial) | C,R | — | — |
| **Student ID Roster (`current_student_ids`)** | R/Lock (1 ID) | C,R,U,D | R,C/U (UI) | — | — | R | — | — |
| **QR Gate / Meal / Kit Scanning** | — | V,U (All) | V (`gate`,`tshirts`) | V/R (`tickets`) | — | V (`tshirts`) | V,U (Own Dept) | — |
| **Guest & Staff Card Batches** | — | C,R,U,D,E | C,R,U,E (`Guest` only) | — | — | — | V,A (Activate/Food) | — |
| **ID Card Bulk Studio & Exports** | R,E (Own Card) | R,U,D,E | R,E | R,E | — | R,E | — | — |
| **Donations & Hall of Fame** | C (Pay), R (Public) | R,U,E | R | — | R,E | — | — | — |
| **Central Finance Treasury & Expenses** | R (Published Only) | C,R,U,A,D,E | — | — | — | — | — | — |
| **Legacy Budgets & Staff Finances** | — | C,R,U,A,D,E | — | — | C,R,U,A,E | — | C,R (`FINANCE_STAFF`) | — |
| **Digital Souvenir Contributions & Book** | C,R (Public Book) | C,R,U,A,D,E | — | — | — | — | — | R,U,A (Perm-based) |
| **User Accounts, Roles & Passwords** | — | C,R,U,D | — | — | R (`FINANCE_STAFF` mgr link) | — | — | — |
| **Website Governance & Audit Logs** | R (Gov Status) | R,U (Gov), R,E (Audit) | — | — | — | — | — | — |

### 4.3 Permission Enforcement Across Architectural Layers

| Layer | Implemented Enforcement Mechanism | Known Bypass / Gap Caveat |
| :--- | :--- | :--- |
| **Frontend UI (`src/`)** | `PORTAL_ROLE_CONFIGS[role].allowedTabs`, `shouldShowLoginPage`, `AccessDeniedGate`, `hasDepartmentPermission()`, `ForcePasswordChangeGate`. | UI-only checks do not stop direct API/RPC calls; `AdminDashboard.tsx:422` holds synthetic `effectiveAdmin` fallback object when logged out (`SEC-12`). |
| **Edge Functions (`supabase/functions/`)** | `admin-audit` enforces strict `super_admin` JWT + active/unlocked check; `verify-student-id` enforces active `staff_accounts` / `admin_accounts` JWT; `finance-documents` checks `super_admin` JWT for private signed URLs; `souvenir-api` validates bearer token + `souvenir_roles` permissions. | `verify-payment` secondary helpers allow unauthenticated invocation (`SEC-09`); `finance-documents` allows `*.vercel.app` CORS (`SEC-13`); `souvenir-api` CAPTCHA disabled in `20270522` + replayable if enabled (`SEC-10`, `SEC-27`). |
| **PostgreSQL DB (`supabase/migrations/`)** | Row-Level Security (`ENABLE ROW LEVEL SECURITY`) + `REVOKE ALL FROM PUBLIC, anon` + `SECURITY DEFINER` helpers (`current_admin_role()`, `current_event_staff_role()`, `finance_require_super_admin()`, `souvenir_staff_has_permission()`). | Critical leaks remain: `rpc_lookup_ticket` open to `anon` (`SEC-17`); `v_finance_authoritative_reg_collections` missing `security_invoker = true` (`SEC-18`); `rpc_verify_and_approve_service` trusts `p_staff_id` without checking `auth.uid()` (`SEC-08`); unrate-limited `anon` donation & QR lookups (`SEC-19`, `SEC-20`); staff `INSERT` spoofing on audit tables (`SEC-25`). |

### 4.4 Intentionally Public Features That MUST Keep Working Without Login
To preserve business operations, future security hardening **must not require authentication** for:
1. Reading bilingual Homepage sections, `rpc_get_public_governance_settings()`, `rpc_get_public_reunion_stats()`, `rpc_get_public_committee_directory()`, `notices`, `gallery_media`, and `about_contact_content`, plus submitting to `inquiries`.
2. Reading published financial transparency via `rpc_finance_public_transparency()` and public receipt previews via `finance-documents` when explicitly marked public & within Asia/Dhaka schedule.
3. Completing full online alumni & current student registration (`rpc_verify_student_id`, `rpc_reserve_student_id` or server-managed reservation inside checkout, uploading applicant portrait, invoking `verify-payment` `initiate-payment` -> PayStation redirect -> return verification -> `check-recovery-status` / `PaymentRecoveryBanner`).
4. Making standalone PayStation donations (`initiate-payment` -> `record-donation` / IPN), viewing aggregate donor Hall of Fame (`rpc_get_public_donations`), and verifying one's own donation history (once hardened to full 11-digit match + rate limit).
5. Retrieving & printing verified tickets / Thank You cards via deep link QR URLs (`/ticket/:id`, `/verify-parent-pass`) and the Find Ticket page (`secure-ticket-lookup`), returning ONLY non-sensitive ticket/ID card data + female phone masking.
6. Browsing the published Souvenir flipbook and submitting/tracking memories via `/souvenir/write-your-memories` (`souvenir-api` with server-enforced rate limits and effective single-use CAPTCHA).

---

## 5. COMPLETE USER JOURNEY ANALYSIS

All major journeys follow the evidence hierarchy (**[IMPLEMENTED]** unless flagged as **[DOCUMENTED]** or **[INFERRED / UNVERIFIED RUNTIME]**).

### 5.1 Journey 1: Online Registration, PayStation Checkout & Interrupted Return Recovery

- **Starting Condition:** Public visitor lands on `/register` (`governanceStatus === 'ready'`, `registrationOpen === true`, target category open, `paymentEnabled === true`).
- **User Interaction:** Selects Alumni or Current Student (`verifies Student ID` if current), fills bio/class/T-shirt details, uploads or captures photo, optionally adds eligible guardian, optionally adds reunion donation, and clicks Submit.
- **Frontend Processing:** `validateRegistrationData()` validates BD mobile (`01[3-9]...`), photo, batch/class, and `isGuardianEligible()`. `compressImageTo200KB()` optimizes image and uploads to `student-photos` (`StudentPhotoStorageService`). Auto-saves form draft in `localStorage['plscf_registration_draft']`. For current students, calls `StudentIdService.reserveStudentId(id, 15)` (`rpc_reserve_student_id`). Opens `PaymentModal`, persists pending recovery state in `localStorage['plscf_pending_payment_session']`, and invokes `PayStationService.createPayment()`.
- **Backend Processing:** `verify-payment` Edge Function (`executeInitiatePayment` in `initiationHandler.ts`) fetches authoritative `portal_fee_settings`, validates flow switches, computes authoritative fees (`feeValidation.ts`), verifies `return_origin` against `APP_ALLOWED_ORIGINS` (`callbackUrl.ts`), upserts `pending_orders` (`status = 'pending'`, `gateway_status = 'initiated'`), posts form-urlencoded payload to PayStation `/initiate-payment`, validates returned URL ends in `.paystation.com.bd`, updates `pending_orders.gateway_status = 'processing'`, and returns hosted checkout `payment_url`.
- **Database State Changes:** `current_student_ids.reservation_expires_at` set (+15m); `pending_orders` row inserted; on successful verification/IPN, `rpc_promote_pending_order_to_registration` inserts into `registrations_2027` (+ `guardian_registrations_2027` when `has_parent = true`), triggers allocate 5-digit `card_serial_number` (`card_serial_registry`), inserts `financial_ledger`, marks `current_student_ids.verification_status = 'USED'`, and sets `pending_orders.status = 'paid'`.
- **Expected Output:** Browser redirects to PayStation, returns to `?payment_return=1&type=registration&invoice=...`, modal polls/verifies (`verify-payment`), saves record locally for immediate display, resets form draft, and shows verified Ticket/ID badge (`TicketView`).
- **Failure / Cancellation / Retry / Recovery Behaviour:**
  - *Window closed or network drop after payment:* `PaymentRecoveryBanner` detects `plscf_pending_payment_session` on next page visit -> invokes `verify-payment(check-recovery-status)` -> resumes verification/Ticket view; **or** PayStation server IPN (`action=ipn`) **or** 48-hour `pg_cron` (`reconcile-pending-orders`) promotes the order server-side even if user never returns!
  - *User cancels on PayStation or modal:* Modal releases `current_student_ids` reservation, records non-fatal failure status via `record-payment-outcome` (`cancelled` / `failed`), preserves `plscf_registration_draft`, and returns user cleanly to form for retry with a fresh invoice (`PLSCF27-*`).
- **Final State:** Either `registrations_2027` (`payment_status = 'paid'`) + `guardian_registrations_2027` + active Ticket QR, OR unpaid `pending_orders` (`failed`/`cancelled`/`expired`) safely isolated in `PendingPaymentsPanel` without polluting registered totals.

```mermaid
flowchart TD
    Start["Visitor opens /register"] --> GovCheck{"Governance Ready & Category Open?"}
    GovCheck -- "No" --> ClosedCard["Show GovernanceClosureNoticeCard"]
    GovCheck -- "Yes" --> FormFill["Fill Form + Photo Upload + Optional Guardian/Donation"]
    FormFill --> ClientVal{"Client Rules Valid?"}
    ClientVal -- "No" --> FormErr["Show Field Errors & Preserve Draft"]
    ClientVal -- "Yes" --> CurCheck{"Current Student?"}
    CurCheck -- "Yes" --> ReserveID["rpc_reserve_student_id (15m lock)"]
    CurCheck -- "No" --> CallEdge
    ReserveID --> CallEdge["Edge verify-payment: initiate-payment"]
    CallEdge --> ServerCalc["Recompute Fee + 2% Charge + Save pending_orders"]
    ServerCalc --> RedirectPS["Redirect to Hosted PayStation Checkout"]
    RedirectPS --> ReturnPath{"Outcome?"}
    ReturnPath -- "Browser Returns Paid" --> EdgeVerify["Edge verify-payment -> /transaction-status"]
    ReturnPath -- "User Drops Browser" --> AsyncPath["PayStation IPN or pg_cron Reconcile / Banner Recovery"]
    ReturnPath -- "Cancelled / Failed" --> OutcomeLog["record-payment-outcome -> Preserve Form Draft for Retry"]
    EdgeVerify --> Promote["rpc_promote_pending_order_to_registration"]
    AsyncPath --> Promote
    Promote --> FinalPaid["registrations_2027 + Serial + Active QR Ticket"]
```

### 5.2 Journey 2: Venue Desk Manual Enrollment, Dual Approval & Central Finance Sync

- **Starting Condition:** Authorized `registration_officer`, `admin`, or `super_admin` logs into Admin Portal (`manualRegistration` tab).
- **User Interaction:** Chooses participant category (`former`, `current`, or `guardian` attached via `rpc_lookup_student_for_manual_guardian`), fills details, enters custom collected fee (`>= 1` BDT), selects payment mode (`Cash`, `bKash`, `Bank Transfer`, or `PayStation Online`), captures/uploads photo, submits.
- **Frontend & Backend Processing:** `ManualRegistrationService` persists into `public.manual_registrations` via `rpc_create_manual_registration` (plus optional `verify-payment` `manual_venue` PayStation session if PayStation mode chosen).
- **Database State Changes:**
  - *Creation:* Row in `manual_registrations` (`registration_approval_status = 'pending'`, `financial_approval_status = 'pending'`, `payment_status = 'pending'`, `total_paid = 0`). Zero rows written to `registrations_2027`.
  - *Financial Approval (`rpc_approve_manual_financial` by `super_admin` or `finance_manager`):* Updates `manual_registrations.financial_approval_status = 'approved'`, `payment_status = 'paid'`. Note: `fn_post_manual_financial_to_central_finance()` (`20270605`) writes `MANUAL_CASH` into `finance_hand_cash_collections` (`HCS-*`) & `finance_cash_transactions` (`CASH_RECEIVED`), and tags `MANUAL_BKASH`/`MANUAL_BANK`.
  - *Registration Approval (`rpc_approve_manual_registration` by `super_admin` or `finance_manager`):* Upserts row into `registrations_2027` (or `guardian_registrations_2027`), assigns 5-digit card serial via trigger, updates `current_student_ids`, and links finance posting cleanly.
- **Expected Output / Failure / Cancellation / Final State:** Provisional printed pass displays `PENDING APPROVAL` watermark (`TicketView.tsx`) and rejects QR scans until **both** registration and financial approvals succeed. Rejection calls `rpc_reject_manual_registration` or `rpc_reject_manual_financial` with mandatory reason and audit log (`manual_registration_audit_logs`).

```mermaid
flowchart LR
    Desk["Venue Officer creates entry"] --> Staging["manual_registrations (Pending Reg & Pending Fin)"]
    Staging --> Choice{"Payment Channel?"}
    Choice -- "PayStation Online (manual_venue)" --> PSVerify["Gateway Verified -> Auto Financial Approved"]
    Choice -- "Cash / bKash / Bank Transfer" --> WaitFin["manualApproval Queue"]
    PSVerify --> RegApprove
    WaitFin --> FinApprove["Finance Manager / Super Admin: rpc_approve_manual_financial"]
    FinApprove --> CFPost["fn_post_manual_financial_to_central_finance (20270605)"]
    CFPost -- "Cash" --> HCS["Insert HCS-* & CASH_RECEIVED"]
    CFPost -- "bKash / Bank" --> Tagged["Tagged MANUAL_BKASH / MANUAL_BANK"]
    WaitFin --> RegApprove["Approve Registration: rpc_approve_manual_registration"]
    RegApprove --> LiveTable["Promoted to registrations_2027 / guardian_registrations_2027 + Active QR"]
```

### 5.3 Journey 3: Public Donation, Thank You Card & Personal Donation Lookup

- **Starting Condition:** Public visitor opens `/donate` (`donationOpen === true`, `governanceStatus === 'ready'`).
- **User Interaction:** Enters donor profile, BD mobile (`11` digits), donation amount (`>= minDonation`, verified `200` BDT fallback/SQL floor), optional anonymity flag, optional purpose, and pays via PayStation. Or searches Hall of Fame / Personal Donation History.
- **Frontend & Backend Processing:** `DonationPage.tsx` saves pending donation context in `PayStationService`, invokes `verify-payment(initiate-payment)` with `order_type = 'donation'`, redirects to PayStation. On return, invokes `verify-payment(record-donation)` -> `resolveAuthoritativeDonationPrincipal()` removes the `2%` fee to recover exact principal -> calls `rpc_record_donation()`.
- **Database State Changes:** Updates `pending_orders`, inserts into canonical `donations` and `donations_2027` (synced via trigger `trg_sync_donations_2027_to_canonical`), writes `financial_ledger`.
- **Expected Output & Failure Recovery:** Thank You Card modal (`ThankYouCardModal`) generated with Donation ID/Token (`DON-2027-*`). Interrupted checkouts recover via `PaymentRecoveryBanner` (`plscf_returned_donation_invoice`) or PayStation IPN. Personal history queries invoke `rpc_verify_personal_donation_history` (currently using a 4-digit phone suffix match without rate limits — `SEC-20`).

### 5.4 Journey 4: Ticket Lookup & Event-Day Gate / Meal / Kit Verification

- **Starting Condition:** Participant presents digital or printed QR pass at `/find-ticket` or to scanner staff at `/scanner/:module`.
- **User Interaction:**
  - *Public Ticket Lookup:* Enters Registration/Donation ID or Mobile Number (`TicketLookupModal`).
  - *Event Scanner:* Staff authenticates (`ScannerPortal`), selects assigned station (`Gate`, `Breakfast`, `Lunch`, `Dinner`, `Dress`, `Multi-Station`), scans QR URL/token or enters ID/serial (`verifyStudentTicket`).
- **Frontend & Backend Processing:**
  - *Public Lookup:* Invokes Edge Function `secure-ticket-lookup` (strict HMAC rate limit + exact ID & 11-digit phone check), **currently with an insecure client fallback** to PostgREST `rpc_lookup_ticket` (`SEC-17`).
  - *Staff Scan:* Calls `rpc_verify_student_qr` (first) or Edge Function `verify-student-id` (fallback). Before confirming meal/kit/gate, `hasDepartmentPermission()` checks department scope (`MealControlService` also verifies Asia/Dhaka meal window for meals).
- **Database State Changes:** Confirms via `rpc_confirm_gate_event` (`gate_events`), `rpc_confirm_food_distribution` (`food_distributions`), `dress_distributions` (sync trigger `trg_dress_sync_registration`), or legacy `rpc_verify_and_approve_service` (`SEC-08`). Also handles Guest (`rpc_activate_guest_card` / `rpc_collect_guest_food`) and Staff (`rpc_activate_staff_card` / `rpc_collect_staff_food`).
- **Expected Output & Failure Handling:** Single-claim atomic guards reject second breakfast/lunch/dinner/T-shirt pickups cleanly; unpaid/unapproved/revoked tickets show denial banners. Note scanner sessions persist profile JSON to `localStorage['plscf_test_staff_session']` (`SEC-22`).

### 5.5 Journey 5: Central Finance Expense Entry, Proof Vault & Public Transparency

- **Starting Condition:** `super_admin` logs into `/dashboard/super-admin` -> `centralFinance` tab.
- **User Interaction:** Opens `+ Add Expense`, enters category/subcategory, amount, vendor, payment source (`BANK`, `CASH`, `PERSONAL_ADVANCE`), responsible person & mobile, uploads receipt PDF/image (`finance-documents` bucket) or provides ≥ 5-char missing receipt reason, confirms duplicate check (`rpc_finance_check_duplicates`), saves (`DRAFT`), submits (`SUBMITTED` -> `PENDING_VERIFICATION` -> `VERIFIED` -> `APPROVED`), and optionally sets `public_visibility = true`.
- **Database State Changes:** Inserts `finance_expenses`, `finance_expense_documents`, immutable `finance_approval_history` & `finance_audit_logs`; if `CASH`, inserts `CASH_EXPENSE` into `finance_cash_transactions`; if `PERSONAL_ADVANCE`, unlocks reimbursement payouts in `finance_reimbursements` (preventing double expense counting).
- **Expected Output & Rollback/Void:** Live dashboard balances update atomically; public homepage displays published summaries & popup category ledgers via `rpc_finance_public_transparency()` during configured `Asia/Dhaka` schedule. Voids/deletions run through `rpc_finance_preview_tx_mutation()` impact check first so balances never silently corrupt.

### 5.6 Journey 6: Souvenir Public Memory Submission, Editorial Review & Flipbook Publication

- **Starting Condition:** Visitor opens `/souvenir` (`SouvenirPage.tsx`) or `/souvenir/write-your-memories`.
- **User Interaction:** Optionally looks up existing registration (`lookup_registration`) to auto-fill batch/name, writes memory in `SouvenirRichEditor`, attaches compressed photo/audio/doc (`create_signed_upload`), enters math CAPTCHA answer (when `require_captcha_challenge` enabled), submits (`submit_contribution`), saves `tracking_id` + edit token. Later tracks status or applies requested corrections.
- **Staff / Admin Flow:** Editorial staff log into `/souvenir/staff-login` (`souvenir-api` `staff_login`), review/edit/approve/request corrections (`rpc_souvenir_staff_review_action`), assign submissions to chapters/pages, and Super Admin publishes new version (`souvenir_publication_versions`).
- **Expected Output & Final State:** Public flipbook renders published pages with `jQuery` + `turn.js` while reading progress saves via `souvenirService` (`SEC-24` unauthenticated `reg:`/`staff:` overwrite caveat).

```mermaid
flowchart LR
    Writer["Public Contributor (/souvenir/write-your-memories)"] --> MediaUp["Optional: create_signed_upload -> Private Souvenir Buckets"]
    MediaUp --> SubAPI["souvenir-api: submit_contribution + stripDangerousHtml()"]
    SubAPI --> SubDB[("souvenir_submissions (pending)")]
    SubDB --> TriggerNotif["Trigger -> souvenir_notifications"]
    TriggerNotif --> StaffLogin["Editorial Staff (/souvenir/staff-login)"]
    StaffLogin --> Review{"Editorial Decision"}
    Review -- "Correction Requested" --> EditTok["Contributor Edits via Tracking + Edit Token"]
    EditTok --> Review
    Review -- "Approved" --> Layout["Super Admin / Editor Assigns Chapter & Page"]
    Layout --> Publish["Publish Version -> Live 3D Flipbook Reader"]
```

---

## 6. REGISTRATION SYSTEM DEEP ANALYSIS

### 6.1 Registration Types & Their Exact Differences

| Dimension | Alumni (`former`) | Current Student (`current`) | Guardian / Parent (`guardian` / `hasParent`) | Venue Desk (`manual_registrations`) | Guest & Staff Cards |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Canonical Prefix** | `PLSCF-2027-F...` | `PLSCF-2027-C...` | `PLSCF-2027-G...` (`G-2027-...` legacy) | `MRG-...` (staging) -> `PLSCF-2027-*` (approved) | `GST-...` / `STF-...` |
| **QR Token Format** | 6-char `[A-Z2-9]` | 6-char `[A-Z2-9]` | `P-` + token (`P-XXXXXX`) | 6-char `[A-Z2-9]` (inactive until dual-approved) | Card token + QR payload |
| **Student ID Pre-Check** | None | Mandatory (`current_student_ids` ACTIVE & unused) | Linked student must exist (or co-registered) | Required if `category = 'current'`; linked student lookup if `guardian` | None |
| **Online Fee Source** | `feeSettings.formerStudentFee` | `feeSettings.currentStudentFee` | `feeSettings.parentFee` (fallback `500` BDT) | **Bypassed:** Custom `financialAmount >= 1` BDT | Free / institutional batch |
| **2% Gateway Charge** | Always added | Always added | Added on `parentFee` | **0 BDT** (`Cash`/`bKash`/`Bank`); **+2%** if `PayStation Online` | N/A |
| **Serial Pool** | `card_serial_registry` (`00450–99999`) | `card_serial_registry` (`00450–99999`) | `card_serial_registry` (`00450–99999`) | Allocated upon approval into `registrations_2027`/`guardian_*` | Guest uses `card_serial_registry`; Staff separate |

### 6.2 Eligibility, Validation, Fields & Duplicate Prevention
- **Eligibility Rules (`src/utils/rules.ts`):**
  - **Batch & Class:** UI allows Former passing years (`1962–2025` per documented requirements / form selectors) and Current students (`Play`–`Class 12` / validated roster ID). **Server Enforcement Note (`BUG-FUNC-09` context):** Backend `registrationPayload.ts` validates required fields, BD mobile (`^01[3-9][0-9]{8}$`), allowed relations (`father`, `mother`, `sister`, `husband`), and valid photo reference, **but does not re-enforce alumni batch bounds or gender-based guardian eligibility inside PostgreSQL triggers/RPCs** (client-enforced only).
  - **Guardian Eligibility (`isGuardianEligible`, `rules.ts:135-146`):** Returns `true` ONLY if `gender === 'female'` (former or current) **OR** `(category === 'current' && gender === 'male' && isStudentBelowClass6(currentClass))` where `isStudentBelowClass6` matches Play, Nursery, KG, Class 1–5. Wait — male students in Class 6+ and male alumni are blocked in UI (`isGuardianEligible` returns `false`), whereas Venue Desk (`ManualRegistrationTab`) allows authorized officers to link eligible/approved guardians per desk policy.
- **Required Form Fields & Photo Handling:**
  - `fullName` (English required; `fullNameBn` optional), `mobileNumber` (`01[3-9]xxxxxxxx`, normalized stripping `+880`/`880`), `address`, `tShirtSize` (`'XS' | 'S' | 'M' | 'L' | 'XL' | 'XXL' | 'XXXL' | 'Oversize 50'`), `photoUrl` (mandatory for online registration; validated by `fileValidation.ts` magic bytes + compressed to ≤ 200 KB in browser via `imageCompressor.ts` -> uploaded to `student-photos` bucket). Optional: `email`, `bloodGroup`, `groupOrSection`, `rollNumber`, `donationAmount`.
- **Duplicate Prevention:**
  - Online: `current_student_ids` status check (`AVAILABLE` only; blocks `USED`, `ALREADY_USED`, and active `RESERVED` windows via `rpc_reserve_student_id` — note earlier audit `BUG-FUNC-02` on reservation omitting `'ALREADY_USED'` should be verified during remediation). Server promotion (`20270607`) enforces unique constraints on `transaction_id`, `qr_token`, `id`, and checks duplicate active student/guardian entries.
  - Venue Manual (`20270605`): `rpc_create_manual_registration` & `rpc_lookup_student_for_manual_guardian` block duplicate `student_id` / duplicate active guardian link across both `registrations_2027` and `manual_registrations`.

### 6.3 Fee Calculation, Registration IDs, Status Lifecycle & Editing
- **Fee Calculation (`calculateTotalFee`, `rules.ts:359-378`):**
  - `subtotal = baseFee + (hasParent ? parentFee : 0) + validDonation`
  - `gatewayCharge = Math.round(subtotal * 0.02 * 100) / 100` (uniform `2%`, matching `feeValidation.ts` & `20270414`).
  - **Code Discrepancy Preserved in Repo:** `rules.ts:369` defaults missing `parentFee` to `500`, whereas `PaymentModal.tsx:79` still falls back to `1500` if `feeSettings.parentFee` is undefined. Keeping `portal_fee_settings.parentFee` explicitly populated in DB prevents divergence.
- **ID & Serial Generation:**
  - Registration IDs use prefixes `PLSCF-2027-F...` (former), `PLSCF-2027-C...` (current), `PLSCF-2027-G...` (guardian). Client/modal invoice & manual suffixes use `Math.random()` (`SEC-29`), whereas **card serials (`00450–99999`)** are generated authoritatively in PostgreSQL triggers (`trg_registrations_2027_card_serial`, `trg_guardian_registrations_2027_card_serial`).
- **Status Transitions:**
  - Online: `Draft (local)` -> `pending_orders.status='pending'` (`initiated` -> `processing`) -> `registrations_2027.payment_status='paid'` (`registration_approval_status='approved'`). Failure paths: `'failed' | 'cancelled' | 'expired'`. Refunds (Super Admin Central Finance): `'refunded'`.
  - Manual: `manual_registrations` (`registration_approval_status`: `'pending' | 'approved' | 'rejected'`; `financial_approval_status`: `'pending' | 'approved' | 'rejected'`). Ticket QR activation requires **both** `'approved'` (`TicketView` & scanner RPCs).
- **Editing, Cancellation & Deletion:**
  - **Edit:** `AdminEditAttendeeModal` -> `SupabaseService.adminUpdateRegistration()` -> `rpc_admin_update_registration` (`20270409`), updating allowed fields cleanly (including syncing linked guardian fields).
  - **Delete / Cancel:** `SupabaseService.deleteRegistration()` -> `rpc_delete_registration` (`20270322`), restricted to `super_admin`/`admin`, marks card serial `CANCELLED` via AFTER DELETE trigger (`20270519`), resets `current_student_ids` availability, and deletes child distribution records. *(Legacy audit noted `BUG-FUNC-10` regarding cleanup across `used_registration_id` and `manual_registrations` — verify before refactoring `rpc_delete_registration`.)*

---

## 7. PAYMENT SYSTEM AND PAYSTATION

### 7.1 Authoritative Payment Architecture
**Authoritative Source of Payment Truth:** For all online transactions, **PayStation's live `/transaction-status` / `/v2/transaction-status` API queried server-side by the `verify-payment` Deno Edge Function** is the sole source of payment truth — never browser query parameters, client amounts, client `rpc_verify_payment` arguments, or raw PayStation IPN webhook POST fields alone.

### 7.2 Step-by-Step Payment Flow & Endpoint Matrix

1. **Order Initiation (`action = 'initiate-payment'` / `'create-payment'`):**
   - Anonymous public users (`registration`, `donation`) and authenticated staff (`manual_venue`) call `supabase.functions.invoke('verify-payment', { body: { action: 'initiate-payment', ... } })`.
   - `executeInitiatePayment()` (`initiationHandler.ts`) loads live `portal_fee_settings` from `system_settings`, verifies `paymentEnabled === true` and registration/donation open flags, runs `computeAuthoritativeOrderAmount()` (`feeValidation.ts`), locks `callback_url` to `APP_ALLOWED_ORIGINS` (`?payment_return=1&type=...&invoice=...`), validates registration/donation/venue payload, upserts `public.pending_orders` (`gateway_environment = PAYSTATION_ENV`), and calls PayStation `/initiate-payment` using secret `PAYSTATION_MERCHANT_ID` and `PAYSTATION_PASSWORD`.
   - Note: Frontend explicitly sets `pay_with_charge = '0'` because our platform subtotal already includes the **2%** charge (`initiationHandler.ts:328-331`).
2. **Hosted Checkout & Customer Return:**
   - Browser saves `plscf_pending_payment_session` (plus `plscf_registration_draft`) and redirects to `createData.payment_url` (validated `https://*.paystation.com.bd`).
   - User pays via bKash, Nagad, Rocket, or Debit/Credit Card on PayStation, then PayStation redirects back to `callback_url` (`?payment_return=1&type=...&invoice=...`).
   - `App.tsx` / `DonationPage.tsx` reads return params (`status` query param if failed/cancelled vs unknown/paid) and either logs non-paid diagnostic via `record-payment-outcome` or triggers verification modal/polling.
3. **Server Verification, Currency Checks & Finalization (`action = 'verify-payment'` / `'record-donation'` / `'ipn'`):**
   - Requires `PAYSTATION_ALLOW_PAYMENT_FINALIZATION === 'true'` (fail-closed guard).
   - Enforces **Sandbox vs Production Environment Isolation (`isCrossEnvironmentOrder`)**: production Edge Function refuses sandbox orders and vice versa (`HTTP 409`).
   - Queries PayStation `/v2/transaction-status` (by `trxId`) or `/transaction-status` (by `invoice_number`).
   - Runs **`resolveCurrencyVerification()` (`currencyStrategy.ts`)**: Never blindly defaults missing currency! Accepts explicit `'BDT'`, or (only when `PAYSTATION_ALLOW_ORDER_BOUND_CURRENCY_ATTESTATION` is enabled) verifies missing PayStation currency against `pending_orders.currency === 'BDT'` AND exact `amount` & `request_amount` match.
   - Generates HMAC-SHA256 `serverSignature` using `PAYMENT_SIGNING_SECRET` and executes PostgreSQL `SECURITY DEFINER` RPCs as `service_role`:
     - Registrations / Manual Venue -> `rpc_verify_payment` -> `rpc_promote_pending_order_to_registration` (`20270607`, with `EXCEPTION WHEN unique_violation` concurrency protection and duplicate `transaction_id` / `id` idempotency).
     - Donations -> `resolveAuthoritativeDonationPrincipal()` strips the 2% fee back to pure net donation -> `rpc_record_donation` (`20270413`, validates min donation `200`, syncs `donations` + `donations_2027`, marks `pending_orders.status = 'paid'`).
4. **Recovery & Background Reconciliation:**
   - **Browser Reload Banner (`PaymentRecoveryBanner.tsx`):** Checks `plscf_pending_payment_session`; calls `verify-payment(check-recovery-status)`. If already promoted or superseded by a later paid registration, resolves banner; otherwise lets user re-open `PaymentModal` in `'verifying'` step (`recoverOrderByInvoice`).
   - **Autonomous Server Cron (`pg_cron` `20270502` -> `reconcile-pending-orders`):** Secured by `RECONCILE_CRON_SECRET` (`x-reconcile-secret`) or `service_role`/Admin JWT. Polls up to `15` pending orders per run across two pools (7 created 45s–30m ago + 8 older up to 48h ordered by `last_gateway_check_at ASC NULLS FIRST`) and promotes any paid orders silently even if user closed browser AND IPN failed!
   - **Admin Inspection (`PendingPaymentsPanel` -> `check-pending-order-status`):** Authenticated admins verify live PayStation status before deleting/settling a pending order (`safe_to_delete` guard prevents deleting paid orders!).
5. **Authentication Requirements Across `verify-payment` Actions:**
   - **Public / Anonymous Allowed:** `initiate-payment` (`registration`/`donation`), `verify-payment`, `record-donation`, `ipn`, `check-recovery-status`, `record-payment-outcome`, `transaction-status-v1`, `transaction-status-v2` *(SEC-09 & SEC-28 flag that `transaction-status-*`, `check-recovery-status`, and `record-payment-outcome` lack auth or HMAC recovery tokens today)*.
   - **Admin / Cron Auth Required:** `check-pending-order-status` (admin JWT), `reconcile-pending-orders` (cron secret or admin JWT), plus `initiate-payment` for `manual_venue` (though `initiationHandler.ts` checks payload rather than JWT at initiation — relies on Edge/client call path).
6. **Downstream Effects of Payment Confirmation:**
   - **Registration:** Row created/promoted in `registrations_2027` (`payment_status = 'paid'`), optional `guardian_registrations_2027` created, `current_student_ids` locked as `'USED'`, `pending_orders.status = 'paid'`, `promoted_registration_id` linked.
   - **Ticket / QR:** Unique 6-char `qr_token` (`+ P-` for guardian) and permanent 5-digit `card_serial_number` (`00450..99999`) become immediately active for Ticket Lookup & Scanners.
   - **Finance & Dashboard:** `financial_ledger` row created (`rpc_promote_pending_order_to_registration`), **Online Registration** / **Online Donation** collections & **Pending Gateway Settlement** increase automatically in Central Finance (`fn_finance_compute_metrics`), `ReunionStatsService` total increments, and Thank You Card / Ticket Receipt become printable.
   - **Notifications:** **In-app UI confirmation only** (immediate `TicketView` / `ThankYouCardModal` / recovery banner). No email/SMS receipt is sent by backend code.

### 7.3 Payment Sequence Diagram

```mermaid
sequenceDiagram
    autonumber
    actor User as Public User / Venue Officer
    participant SPA as React SPA (PaymentModal / DonationPage)
    participant EF as Edge Function (verify-payment)
    participant DB as PostgreSQL (pending_orders / system_settings)
    participant PS as PayStation Bangladesh

    User->>SPA: Submit form & confirm fee + 2% charge
    SPA->>SPA: Save draft & plscf_pending_payment_session
    SPA->>EF: POST initiate-payment (payload, order_type, return_origin)
    EF->>DB: Read portal_fee_settings (fail closed if closed/missing)
    EF->>EF: Recompute authoritative total & verify origin allowlist
    EF->>DB: Upsert pending_orders (status='pending', gateway_status='initiated')
    EF->>PS: POST /initiate-payment (merchantId, password, pay_with_charge=0, callback_url)
    PS-->>EF: Return hosted checkout payment_url
    EF->>DB: Update gateway_status='processing', payment_url
    EF-->>SPA: Return payment_url + invoice_number
    SPA->>PS: Browser redirect to hosted checkout

    User->>PS: Complete bKash / Nagad / Card / Cancel
    par Async Server IPN Webhook
        PS->>EF: POST ?action=ipn (invoice_number, trx_id, trx_status)
        EF->>PS: Verify via /transaction-status or /v2/transaction-status
        PS-->>EF: Confirmed Paid + Amount + Method
        EF->>DB: rpc_handle_paystation_ipn -> rpc_promote_pending_order_to_registration
    and Browser Return Flow
        PS-->>SPA: Redirect callback_url (?payment_return=1&invoice=...)
        SPA->>EF: POST verify-payment (or record-donation)
        EF->>PS: Server-to-server status verification + resolveCurrencyVerification()
        PS-->>EF: Confirmed Paid
        EF->>DB: rpc_verify_payment / rpc_record_donation (idempotent)
        DB-->>SPA: Promoted Registration / Donation + Serial + QR Token
        SPA->>User: Display Verified Ticket / Thank You Card
    end
```

### 7.4 Payment Status Transition Diagram

```mermaid
stateDiagram-v2
    [*] --> pending_initiated: initiate-payment (pending_orders created)
    pending_initiated --> pending_processing: PayStation returned valid payment_url
    pending_initiated --> initiation_failed: Invalid PayStation response/URL

    pending_processing --> pending_failed: record-payment-outcome ('failed')
    pending_processing --> pending_cancelled: record-payment-outcome ('cancelled')
    pending_processing --> pending_expired: TTL / Gateway expired ('expired')

    pending_processing --> paid_promoted: IPN / Browser Verify / Cron Reconcile confirms PAID
    pending_failed --> paid_promoted: Delayed IPN / Cron Reconcile confirms PAID
    pending_cancelled --> paid_promoted: Delayed verification confirms PAID
    initiation_failed --> [*]: User retries with new invoice

    paid_promoted --> settled_bank: Super Admin records finance_bank_settlements (STL-*)
    paid_promoted --> refunded: Admin executes rpc_finance_online_payment_action('AUTHORIZED_REFUND')
    note right of paid_promoted: Locked against record-payment-outcome overwrite & Pending Delete
```

---

## 8. TICKET, QR AND EVENT SERVICE SYSTEM

### 8.1 Ticket Lifecycle, QR Payload & 5-Digit Card Serial Architecture
- **Ticket Creation & Delivery:** Immediately after payment promotion (or venue registration creation with pending watermark), the client renders `TicketView.tsx` containing the attendee summary, print action (`window.print()`), Official Student/Alumni SVG ID Card, and Guardian ID Card (when `hasParent = true`). **Ticket delivery is synchronous in-browser and pull-based via `/find-ticket` — no automated SMS/email link is sent.**
- **Public Ticket Lookup Dual Path:**
  - *Primary (`SupabaseService.lookupVerifiedTicket`, `supabase.ts:1710`):* Calls Edge Function `secure-ticket-lookup` (`RATE_LIMIT_HMAC_SECRET`, regex validation `^[A-Za-z0-9-]{3,60}$` + `^0\d{10}$`, returns masked female mobile & verified paid tickets/donations).
  - *Fallback (`supabase.ts:1735`):* Falls back automatically to PostgREST `rpc_lookup_ticket(p_identifier, p_mobile)` on HTTP/network failure. Because `20270521` regressed `rpc_lookup_ticket` (`SEC-17`), callers directly hitting PostgREST bypass `secure-ticket-lookup` controls!
- **Bulk ID Card Studio & Exports (`idCardStore.ts` + `cardSerial.ts`):**
  - Pulls cards across Alumni, Current Students, and Guardians; validates zero missing serials (`00450–99999`), duplicates, photos, or QR tokens; exports high-res PNG/SVG, custom-size single-card PDF, A4 9-card print sheets, Front+Back duplex PDFs, and hierarchical ZIPs (`Category ZIP`, `Batch ZIP`, `Bundle ZIP`) via `jspdf` + `jszip`.
- **QR Code Anatomy (`src/utils/tokenGenerator.ts`, verified by test suite):**
  - Encodes safe verification URL or JSON (`id` + `qr_token` ONLY — **zero PII phone/email embedded in QR code**!).
  - Guardian QR codes carry `/verify-parent-pass` or `G`/`PAR` prefixes and `P-`-prefixed 6-char tokens (`toGuardianPassRecord`).
  - Manual/scanner input parser handles raw 6-char tokens, canonical `PLSCF-2027-*` IDs, JSON objects, URL query parameters (`?id=...&token=...`), and path segments (`/ticket/...`).

### 8.2 Event-Day Scanning, Authorization & Distribution Controls
- **Four Event Service Scanners (`ScannerPortal.tsx` + Admin tabs):**
  1. **Gate Entry & Exit (`GateScannerModule`):** Logs `CHECK_IN` / `CHECK_OUT` (`gate_events`) via `rpc_confirm_gate_event` and activates VIP Guest Cards (`rpc_activate_guest_card`) & Staff Duty Cards (`rpc_activate_staff_card`).
  2. **Meal Pavilions (`FoodScannerModule` -> `BREAKFAST`, `LUNCH`, `DINNER`):** Enforces both department RBAC (`hasDepartmentPermission`) AND dynamic `Asia/Dhaka` schedule gating (`MealControlService` + `check_meal_scanner_active()` in `2027051402`). Prevents second meal collection atomically per `(registration_id, meal_type)` in `food_distributions` (`rpc_confirm_food_distribution`), `guest_food_collections`, and `staff_food_collections`.
  3. **T-Shirt & Souvenir Kit (`DressScannerModule`):** Tracks T-shirt size & single-claim pickup in `dress_distributions` with DB trigger `trg_dress_sync_registration` updating `registrations_2027.is_tshirt_collected`.
  4. **Multi-Station Super Desk (`MultiStationDesk`):** Unified dashboard for `SUPER_ADMIN` scanner operators.
- **Verification Endpoint Split (`SEC-08` & `SEC-19` Nuance):**
  - Modern UI (`EventStore` / `verifyStudentTicket`) calls `verify-student-id` Edge Function (enforces staff/admin JWT) and `verify_student_token_for_department` (`20270322`, validates `p_staff_auth_id = auth.uid()`).
  - However, legacy SQL `rpc_verify_student_qr` remains `anon`-executable without mandatory token when looking up by ID (`SEC-19`), and legacy `rpc_verify_and_approve_service` trusts `p_staff_id` without checking `auth.uid()` (`SEC-08`).

### 8.3 Minimum Legitimate Data Exposure & Privacy Rules
- **Public Visitor (`TicketLookupModal` / Deep Link QR):** Needs participant name, category, batch/class, card serial number, T-shirt size, photo, linked guardian name/relation, and payment/approval status; **female phone numbers MUST remain masked** (`*******1234` via `maskMobileForIdCard`). Secret `qr_token` must NOT be exposed on unverified/unpaid lookups (`SEC-17`), and unpaid/rejected tickets must NOT verify cleanly (`TicketView` shows big warning).
- **Scanner Staff (`Gate`/`Food`/`Dress`):** Needs ONLY name, photo, category, batch/class, T-shirt size, approval/payment eligibility boolean, card serial, and whether service was already claimed — **phone numbers, email addresses, payment transaction IDs, and financial amounts are intentionally redacted** (`verifyStudentTokenForDepartment` privacy minimization, verified in `npm test`).
- **Admin / Registration Officer:** Full contact & operational fields for verification, support, and attendee editing (`AdminEditAttendeeModal`), governed by portal role.

---

## 9. FINANCIAL MANAGEMENT SYSTEM

### 9.1 Dual Financial Engines Coexisting in the Platform
**[IMPLEMENTED]** The repository contains two coexisting financial management architectures serving different portals:
1. **Central Finance & Expenses (`centralFinance` tab — `super_admin` exclusive):** Modern treasury suite built across migrations `20270513`–`20270606` using `finance_*` tables (`16` tables + view `v_finance_authoritative_reg_collections`).
2. **Legacy Budget, Staff Advances & Portal Finance (`finances` tab & `StaffFinanceModule` — `finance_manager`, `FINANCE_STAFF`, `super_admin`):** Uses earlier `central_budget`, `staff_allocations`, `staff_expenses`, `financial_ledger`, `expenses`, and `expense_categories` tables plus client `calculateFinancialSummary()` (`src/utils/rules.ts`).

### 9.2 Complete Income Streams & Reconciliation Rules

| Collection Channel | Source Table(s) / Tag | Authoritative Central Finance Treatment (`20270603–20270606`) | Fee & Net Revenue Handling |
| :--- | :--- | :--- | :--- |
| **Online PayStation Registration** | `registrations_2027`, `guardian_registrations_2027` (`gateway_provider = 'PAYSTATION'`, `payment_status = 'paid'`) | Counted under **Online Registration** -> adds to **Pending Gateway Settlement** until settled via `finance_bank_settlements` (`STL-*`). | Principal = `registration_fee + parent_fee` (excl. `2%` `gateway_charge` shown separately in Gross Incl. Fees). |
| **Online PayStation Donations** | `donations` (`gateway_provider = 'PAYSTATION'`, `payment_status = 'paid'`) | Counted under **Online Donation** -> adds to **Pending Gateway Settlement**. | Net donation principal recovered via `resolveAuthoritativeDonationPrincipal()`. |
| **Direct Hand Cash (`+ Hand Cash` Modal)** | `finance_hand_cash_collections` (`HCS-*`, `gateway_provider = 'HAND_CASH'`) + `finance_cash_transactions` (`CASH_RECEIVED`) | Counted under **Offline Registration** / **Offline Donation** -> immediately increases **Available Cash Balance**. | `gateway_charge = 0`. Links optionally to existing unpaid registration or creates new cash reg/donation. |
| **Venue Desk Cash (`Manual Cash`)** | `manual_registrations` (`Cash`) -> approved -> auto-posted by `fn_post_manual_financial_to_central_finance` (`20270605`) | Creates `HCS-*` + `CASH_RECEIVED` with `gateway_provider = 'MANUAL_CASH'` -> increases **Offline Registration** & **Available Cash Balance**. *(Replaces Dec 2026 audit gap where Cash was previously invisible!)* | Custom principal (`financial_amount`), `gateway_charge = 0`. Historical backlog settled via `20270604` reconciliation RPCs. |
| **Venue Desk bKash & Bank Transfer** | `manual_registrations` (`bKash` / `Bank Transfer`) -> approved -> tagged `MANUAL_BKASH` / `MANUAL_BANK` (`20270605`) | Included cleanly via `v_finance_authoritative_reg_collections` & `rpc_finance_get_official_report_data` with distinct venue source attribution without double-counting `HCS-*`. | Custom principal (`financial_amount`); bank receipt verification tracked via `rpc_manual_verify_bank_receipt()`. |
| **Other Cash Income** | `finance_cash_transactions` (`CASH_RECEIVED`, non-Hand-Cash, non-opening) | Included in Net Verified Revenue & Cash Balance. | Direct BDT amount. |
| **Patronage & Sponsorships** | N/A (`rms_sponsors` dropped in `20270301`) | Hardcoded `'patronSponsorship': 0` in `officialFinancialReport.ts` and SQL RPCs (`20270524`, `20270605`). | Currently contributes `৳0` automatically unless logged as Donation/Cash Income or Adjustment. |

### 9.3 Expense Categories, Multi-Stage Approval & Reimbursements
- **Categories & Subcategories:** `finance_expense_categories` & `finance_expense_subcategories`, delete-protected by triggers (`trg_protect_cat_delete`, `trg_protect_subcat_delete`) whenever referenced by expenses or adjustments.
- **Expense Lifecycle State Machine (`ALLOWED_EXPENSE_TRANSITIONS`):**
  `DRAFT` -> `SUBMITTED` | `VOIDED` -> `PENDING_VERIFICATION` | `REJECTED` | `VOIDED` -> `VERIFIED` | `REJECTED` | `VOIDED` -> `APPROVED` | `VOIDED` -> `DELETED` (logical soft-delete via `rpc_finance_delete_expense`). Rejected entries may return to `DRAFT`.
- **Mandatory Proof Gate (`rpc_finance_transition_expense`):** Transitioning to `VERIFIED` or `APPROVED` requires ≥ 1 active receipt document in `finance_expense_documents` (bucket `finance-documents`) OR `receipt_missing = true` with `missing_receipt_reason` ≥ 5 characters (`chk_fin_missing_receipt_reason`).
- **Duplicate Check & Zero Double-Counting on Personal Advances:**
  - `rpc_finance_check_duplicates` warns on matching `(amount, expense_date, category_id, responsible person)` without silent merging.
  - `PERSONAL_ADVANCE` expenses enter total category spending immediately upon approval (`totalApprovedExpenses`), increasing `Outstanding Reimbursements`; paying the individual back later via `finance_reimbursements` deducts from Bank or Cash (`reimbursementsBank` / `reimbursementsCash`) without counting the expense a second time.

### 9.4 Exact Mathematical Balance Equations (`fn_finance_compute_metrics`)
Controlled globally (`AUTO_SYNC`, `MANUAL_ADJUSTMENT`, or default `HYBRID`) via `finance_sync_settings` and `finance_adjustments` (`ADJ-00001+`):
- `FinalMetric(AUTO_SYNC) = DB_Amount`
- `FinalMetric(MANUAL_ADJUSTMENT) = Approved_Additions - Approved_Deductions`
- `FinalMetric(HYBRID) = DB_Amount + Approved_Additions - Approved_Deductions`
- `Available Bank Balance = Opening_Bank + Effective_Bank_Settlements + Cash_to_Bank - Bank_to_Cash + Bank_Adj_Net - Bank_Expenses - Bank_Reimbursements`
- `Available Cash Balance = Opening_Cash + Cash_Received (incl. HCS + Opening_Tx) + Bank_to_Cash + Cash_Ledger_Adj_Net + Cash_Adj_Net - Cash_to_Bank - MAX(Cash_Expenses, Cash_Ledger_Expenses) - Cash_Reimbursements`
- `Total Available Balance = Available Bank Balance + Available Cash Balance`
- `Pending Gateway Settlement = Effective_Gateway_Collections (Online Reg + Online Don) - Effective_Bank_Settlements`
- `Outstanding Reimbursements = MAX(0, Personal_Advance_Expenses - Reimbursements_Paid)`
- **Authoritative Total Source:** Central Finance metrics (`fn_finance_compute_metrics`, `rpc_finance_get_revenue_breakdown`, `rpc_finance_get_official_report_data`) are authoritative for treasury reporting; `rpc_finance_get_revenue_breakdown` explicitly renders a **Reconciliation Bridge** explaining variance vs Legacy Registration Portal `SUM(registrations_2027.total_paid)` (e.g., standalone donations, `-gateway_charge`, and adjustments). Note that earlier legacy `calculateFinancialSummary()` in `AdminDashboard` counts `registrationFee + parentFee` locally.

### 9.5 Impact of Mutations, Impact Preview & Official Reporting
- **Mutation Preview Guard (`rpc_finance_preview_tx_mutation`):** Pre-validates balance impact before any edit, void, delete, or `AUTHORIZED_REFUND`, blocking mutations that cause negative balances or violate settlement locks. Online PayStation orders settled in a `VERIFIED` `finance_bank_settlements` batch cannot be refunded/deleted blindly.
- **Official 16-Section Bilingual Reports (`officialFinancialReport.ts`, `centralFinanceReportService.ts`):** Generates multi-page verified PDF audit statements + Excel/CSV exports (neutralizing CSV formulas via `formatCsvRow()`, whereas legacy `FinancialService.generateFinancialReportCsv()` still misses formula escaping — `SEC-07`).
- **Audit History:** All Central Finance actions write append-only records enforced by triggers (`trg_immutable_finance_audit_logs`, `trg_immutable_finance_approval_history`, `trg_immutable_finance_publication_history`).

---

## 10. DATABASE ARCHITECTURE

### 10.1 Schema Reconstruction Basis & Unverified Runtime Boundary
- **Reconstructed State:** Derived statically by replaying all `143` chronological SQL migrations (`supabase/migrations/`) yielding **`94` active tables**, **`19` dropped tables** (notably `15` `rms_*` legacy tables dropped in `20270301`, `registrations_2026` dropped in `20270106`), **`3` views**, **`34` active triggers**, and **`242` function signatures** (`217` `SECURITY DEFINER`).
- **Distinction vs Deployed Live DB:** Because offline analysis cannot query `pg_class` / `pg_policies` / `pg_proc` on production project `hnthoszbkhvygoowtvau`, whether every May–June migration (`20270518`–`20270608`) has been applied cleanly to production — and live rows in `system_settings` / `souvenir_settings` — remains **[INFERRED / UNVERIFIED RUNTIME]**.

### 10.2 Complete Catalog of All 94 Active Tables & Data Classification

| Domain | Active Tables (`public.*`) | Business Purpose | Data Classification | Ownership & Intended Access |
| :--- | :--- | :--- | :--- | :--- |
| **Registrations & Passes** (`5`) | `registrations_2027`, `guardian_registrations_2027`, `manual_registrations`, `current_student_ids`, `registration_migration_conflicts` | Authoritative paid attendees, independent guardian passes (`P-`), venue desk staging (`85` cols), institutional student roster, legacy migration conflicts | **Personal**, **Financial**, **Confidential** (`qr_token`) | Edge `service_role` + authenticated Admin/Staff via strict RLS & RPCs; zero direct `anon` table read |
| **Payments & Gateway** (`3`) | `pending_orders`, `payment_transactions`, `ipn_logs` | Authoritative pre-payment orders (`40` cols, checkout recovery, soft-delete trash), verified gateway transaction log, raw webhook archive | **Personal**, **Financial**, **Confidential** | Edge `verify-payment` (`service_role`); Admin read via `rpc_admin_list_pending_bookings` |
| **Donations** (`3`) | `donations`, `donations_2027`, `donations_2026` | Canonical donation ledger synced with `donations_2027` trigger; legacy 2026 table | **Personal** (phone/email), **Financial**, **Public** (masked Hall of Fame) | Public reads ONLY masked summaries (`rpc_get_public_donations`); mutations `service_role` |
| **Card Serials & ID Print** (`7`) | `card_serial_counter`, `card_serial_registry`, `student_id_cards`, `id_card_download_jobs`, `id_card_download_logs`, `id_card_export_settings`, `batch_id_card_collections` | Centralized 5-digit sequence (`00450–99999`), cross-category registry, SVG/PDF export jobs & staff audit logs | **Internal**, **Personal** (card snapshot), **Confidential** (`qr_token`) | Trigger/RPC managed (`FOR UPDATE`); Admin & authorized ID print operators |
| **Event Scanners & Guest/Staff Passes** (`13`) | `gate_events`, `food_distributions`, `dress_distributions`, `scanner_logs`, `meal_scanner_controls`, `guest_card_batches`, `guest_cards`, `guest_gate_activations`, `guest_food_collections`, `staff_card_batches`, `staff_cards`, `staff_card_activations`, `staff_food_collections` | Campus entry/exit, meal claims + Asia/Dhaka schedules, kit distribution, non-registrant Guest & Staff cards | **Internal**, **Operational** (Guest/Staff PII minimal) | Department-scoped `staff_accounts` + Admins via SECURITY DEFINER scanner/batch RPCs |
| **Central Finance Treasury** (`16`) | `finance_expense_categories`, `finance_expense_subcategories`, `finance_expenses`, `finance_expense_documents`, `finance_hand_cash_collections`, `finance_cash_transactions`, `finance_bank_settlements`, `finance_reimbursements`, `finance_adjustments`, `finance_approval_history`, `finance_audit_logs`, `finance_sync_settings`, `finance_sync_logs`, `finance_publication_settings`, `finance_publication_history`, `finance_homepage_layouts` | Double-entry-style cash/bank ledger, expenses (`72` cols), receipt metadata, hand cash (`HCS-*`), gateway settlements (`STL-*`), adjustments (`ADJ-*`), immutable history, public governance | **Financial**, **Internal**, **Personal** (responsible mobile), **Public** (published summary only) | `super_admin` (`finance_require_super_admin()`); public projections read via `rpc_finance_public_transparency()` |
| **Legacy Finance & Rate Limits** (`8` + `1` RPC table) | `central_budget`, `staff_allocations`, `staff_expenses`, `financial_ledger`, `expenses`, `expense_categories`, `financial_transactions`, `financial_audit_logs` (+ `ticket_lookup_rate_limits` baseline table) | Legacy Finance Manager / `FINANCE_STAFF` budget & expense tables, ledger audit sink, SHA-256 lookup throttling counters | **Financial**, **Internal** | Admins / `finance_manager` / `FINANCE_STAFF`; rate limits strictly `service_role` |
| **Souvenir Subsystem** (`27`) | `souvenir_categories`, `souvenir_editions`, `souvenir_chapters`, `souvenir_layout_revisions`, `souvenir_pages`, `souvenir_page_items`, `souvenir_submissions`, `souvenir_revisions`, `souvenir_attachments`, `souvenir_edit_tokens`, `souvenir_drafts`, `souvenir_publication_versions`, `souvenir_settings`, `souvenir_processing_jobs`, `souvenir_rate_limits`, `souvenir_lookup_rate_limits`, `souvenir_reading_progress`, `souvenir_audit_logs`, `souvenir_storage_metrics`, `souvenir_roles`, `souvenir_permissions`, `souvenir_role_permissions`, `souvenir_staff`, `souvenir_staff_permissions`, `souvenir_staff_assignments`, `souvenir_staff_activity`, `souvenir_notifications` | Complete magazine publishing CMS, rich submissions, private edit tokens, editorial RBAC (`souvenir_roles`/`souvenir_staff`), layout revisions, reading progress, in-app notifications | **Public** (published edition), **Personal** (contributor phones/emails), **Confidential** (edit tokens), **Auth** (`souvenir_staff`) | Public book via `souvenir-api`; staff actions checked against role/permission matrix (`SEC-24` progress gap!) |
| **CMS, Committees & Governance** (`6` + `3` pre-existing/sync tables) | `system_settings`, `about_contact_content`, `gallery_media`, `inquiries`, `organizing_committees`, `organizing_sub_committees` (+ `notices`, `organizing_committee_members`, `organizing_committee_settings` maintained via baseline/committee-sync scripts) | Portal config (`portal_fee_settings`), homepage CMS, public notices/gallery, helpdesk inquiries, leadership hierarchy | **Public**, **Internal** (inquiry contact/private committee phones) | Public read via anonymized RPCs/views (`organizing_committee_members_public`); mutations Admin-only (`SEC-16` residual settings policy) |
| **Identity, Auth & Audit** (`6`) | `admin_accounts`, `staff_accounts`, `id_card_staff_accounts`, `admin_audit_logs`, `admin_audit_history`, `manual_registration_audit_logs` | Role-mapped profiles linked to `auth.users(id)`, forced password change flags, immutable/HMAC audit trails | **Authentication-related**, **Confidential**, **Internal** | Self-profile read + `super_admin` management (`SEC-25` audit INSERT policy gap!) |

*(Exact reconstructed `CREATE TABLE` count verified: `5 + 3 + 3 + 7 + 13 + 16 + 8 + 27 + 6 + 6 = 94` active reconstructed tables in migration lineage, plus `4` active Supabase pre-existing/sync tables `notices`, `organizing_committee_members`, `organizing_committee_settings`, and `ticket_lookup_rate_limits` referenced in runtime policies/RPCs.)*

### 10.3 Active Views & Security Context
1. `public.registrations` (`20270404`): Back-compat view over `registrations_2027` created explicitly **`WITH (security_invoker = true)`** so caller RLS always applies.
2. `public.organizing_committee_members_public` (`20270518`): Public-safe view masking/stripping private phone & email when committee display flags restrict them.
3. `public.v_finance_authoritative_reg_collections` (`20270603010000`): Combines paid online, manual, and guardian collections with unmasked phone & transaction refs. **CRITICAL GAP (`SEC-18`):** Created **without** `security_invoker = true` and `GRANT SELECT ... TO authenticated`, letting any signed-in low-privilege staff member read every paid registrant!

### 10.4 Key PostgreSQL Triggers & Indexes (Verified Highlights)
- **Immutability Triggers:** `trg_enforce_ledger_immutability` (`financial_ledger`), `trg_souvenir_audit_immutable`, `trg_souvenir_staff_act_immutable`, `trg_immutable_finance_audit_logs`, `trg_immutable_finance_approval_history`, `trg_immutable_finance_publication_history`.
- **Identity & Data Integrity Triggers:** `trg_protect_immutable_super_admin` (on `admin_accounts` & `staff_accounts`) + `trg_protect_immutable_super_admin_auth` (on `auth.users`); `trg_protect_cat_delete` / `trg_protect_subcat_delete`; `trg_guard_reimbursement`.
- **Operational Sync Triggers:** `trg_sync_donations_2027_to_canonical`, `trg_dress_sync_registration`, `trg_souvenir_notify_new_sub`, `trg_registrations_2027_card_serial`, `trg_guardian_registrations_2027_card_serial`, `trg_guest_cards_card_serial`, `trg_*_serial_delete` (marks `card_serial_registry.status = 'CANCELLED'`).
- **Constraints & Indexes:** Unique keys on `qr_token`, `invoice_number`, `transaction_id` partial/unique guards, `student_id` on `current_student_ids`, monotonic `serial_number` (`450..99999`) check constraints, `payment_status` & `category` checks.

### 10.5 Database Entity Relationship Diagram (Core Architecture)

```mermaid
erDiagram
    AUTH_USERS ||--o| ADMIN_ACCOUNTS : "auth_user_id"
    AUTH_USERS ||--o| STAFF_ACCOUNTS : "auth_user_id"
    ADMIN_ACCOUNTS ||--o{ STAFF_ACCOUNTS : "assigned_manager_id"

    PENDING_ORDERS ||--o| REGISTRATIONS_2027 : "promoted_registration_id"
    PENDING_ORDERS ||--o| DONATIONS : "donation promotion"
    CURRENT_STUDENT_IDS ||--o| REGISTRATIONS_2027 : "student_id"
    MANUAL_REGISTRATIONS ||--o| REGISTRATIONS_2027 : "approved promotion"

    REGISTRATIONS_2027 ||--o{ GUARDIAN_REGISTRATIONS_2027 : "student_registration_id"
    REGISTRATIONS_2027 ||--o{ GATE_EVENTS : "registration_id"
    REGISTRATIONS_2027 ||--o{ FOOD_DISTRIBUTIONS : "registration_id"
    REGISTRATIONS_2027 ||--o{ DRESS_DISTRIBUTIONS : "registration_id"
    REGISTRATIONS_2027 ||--o{ PAYMENT_TRANSACTIONS : "registration_id"
    REGISTRATIONS_2027 ||--o| CARD_SERIAL_REGISTRY : "canonical serial 00450+"

    GUEST_CARD_BATCHES ||--o{ GUEST_CARDS : "batch_id"
    GUEST_CARDS ||--o{ GUEST_GATE_ACTIVATIONS : "guest_id"
    GUEST_CARDS ||--o{ GUEST_FOOD_COLLECTIONS : "guest_id"

    STAFF_CARD_BATCHES ||--o{ STAFF_CARDS : "batch_id"
    STAFF_CARDS ||--o{ STAFF_CARD_ACTIVATIONS : "card_id"
    STAFF_CARDS ||--o{ STAFF_FOOD_COLLECTIONS : "card_id"

    FINANCE_EXPENSE_CATEGORIES ||--o{ FINANCE_EXPENSE_SUBCATEGORIES : "category_id"
    FINANCE_EXPENSE_CATEGORIES ||--o{ FINANCE_EXPENSES : "category_id"
    FINANCE_EXPENSES ||--o{ FINANCE_EXPENSE_DOCUMENTS : "expense_id"
    FINANCE_EXPENSES ||--o{ FINANCE_APPROVAL_HISTORY : "expense_id"
    FINANCE_EXPENSES ||--o{ FINANCE_REIMBURSEMENTS : "expense_id"
    FINANCE_HAND_CASH_COLLECTIONS ||--o| FINANCE_CASH_TRANSACTIONS : "hand_cash_collection_id"

    SOUVENIR_EDITIONS ||--o{ SOUVENIR_CHAPTERS : "edition_id"
    SOUVENIR_EDITIONS ||--o{ SOUVENIR_PAGES : "edition_id"
    SOUVENIR_CATEGORIES ||--o{ SOUVENIR_SUBMISSIONS : "category_id"
    SOUVENIR_SUBMISSIONS ||--o{ SOUVENIR_REVISIONS : "submission_id"
    SOUVENIR_ROLES ||--o{ SOUVENIR_STAFF : "role_id"
    SOUVENIR_STAFF ||--o{ SOUVENIR_NOTIFICATIONS : "recipient_staff_id"
```

### 10.6 Supabase Storage Buckets & Access Posture

| Bucket ID | Visibility (`public`) | Business Purpose | Known Security Caveat (`SEC-14`, `SEC-27`) |
| :--- | :---: | :--- | :--- |
| `student-photos` | **`true` (Public)** (`20270118`) | Attendee & guardian registration portraits | Anyone knowing/guessing paths can fetch student portraits; direct unauthenticated `INSERT` open to `public` (`20270304`). |
| `committee-photos` | **`true` (Public)** (`20270317`) | Organizing committee member headshots | Public intentionally for committee directory; write restricted to admins. |
| `souvenir-cover-assets` | **`true` (Public)** (`20270511`) | Digital magazine front/back cover artwork | Public intentionally for flipbook display; write restricted to super_admin. |
| `finance-documents` | **`false` (Private)** (`2027051301`) | Expense receipts, vouchers & bank statements | Signed URLs minted by `finance-documents` Edge Function (`SEC-13` `*.vercel.app` wildcard CORS). |
| `payment-receipts` | **`false` (Private)** (`20270104`) | Offline/manual payment slips | `20270104:52` left unauthenticated `"Public can upload payment receipt"` `INSERT` policy. |
| `souvenir-images`, `souvenir-audio`, `souvenir-documents`, `souvenir-thumbnails`, `souvenir-exports` | **`false` (Private)** (`20270508`) | Memory photos, voice recordings, docs, PDF exports | `2027050801:592` permits direct anon storage insert under `submissions/%`; `souvenir-api` `create_signed_upload` lacks CAPTCHA (`SEC-27`). |

---

## 11. FRONTEND AND BACKEND DEPENDENCIES

### 11.1 Functional Dependency Matrix

| Feature | Frontend Component | Service / Hook | Backend Endpoint / RPC | Database Object(s) | Expected Response Shape | Dependent Features Broken If Changed |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Governance & Fee Gate** | `App`, `Header`, `HomePage`, `RegistrationPage`, `DonationPage` | `GovernanceSettingsService`, `AppStore` | `rpc_get_public_governance_settings`, `rpc_update_portal_governance_settings` | `system_settings` (`portal_fee_settings`) | Normalized `FeeSettings` JSON (flags, fees, home sections, manual stats) | Registration open/close UI, fee calculation, Homepage visibility, `verify-payment` amount validation |
| **Online Registration Checkout** | `RegistrationPage`, `PaymentModal` | `PayStationService`, `StudentIdService`, `rules.ts` | `verify-payment` (`initiate-payment`, `verify-payment`), `rpc_reserve_student_id` | `pending_orders`, `current_student_ids`, `registrations_2027`, `guardian_registrations_2027`, `card_serial_registry` | `{ payment_url, invoice_number }`, then verified ticket + `RegistrationRecord` | Payment recovery banner, Ticket lookup, ID Card Studio, Scanners, Central Finance totals |
| **Public Ticket Lookup** | `TicketLookupModal`, `App` deep links | `SupabaseService.lookupVerifiedTicket`, `tokenGenerator` | Edge `secure-ticket-lookup` (+ fallback `rpc_lookup_ticket`) | `registrations_2027`, `guardian_registrations_2027`, `donations`, `manual_registrations` | Masked `{ registration, registrations, donation, type }` JSON | Deep link `/ticket/:id`, `/verify-parent-pass`, Thank You Card download, Souvenir lookup |
| **Scanner QR Verification** | `GateScannerModule`, `FoodScannerModule`, `DressScannerModule`, `MultiStationDesk` | `EventStore`, `SupabaseService.verifyStudentTicket`, `MealControlService` | Edge `verify-student-id` / `rpc_verify_student_qr` / `verify_student_token_for_department` / `rpc_confirm_*` | `staff_accounts`, `registrations_2027`, `guardian_registrations_2027`, `gate_events`, `food_distributions`, `dress_distributions`, `meal_scanner_controls` | Redacted student eligibility + `alreadyCollected` boolean | Event entry, meal distribution, T-shirt issuance, `AllBookings` badges |
| **Venue Desk & Dual Approval** | `ManualRegistrationTab`, `ManualApprovalTab` | `ManualRegistrationService` | `rpc_create_manual_registration`, `rpc_approve_manual_*`, `fn_post_manual_financial_to_central_finance` | `manual_registrations`, `registrations_2027`, `guardian_registrations_2027`, `finance_hand_cash_collections`, `finance_cash_transactions` | `{ success, registration }` + posting code `HCS-*` / `MANREG:*` | Venue helpdesk workflow, Provisional passes, Cash Balance, Official Financial Reports |
| **Donations & History** | `DonationPage`, `FinancialTransparencyDashboard`, `ThankYouCardModal` | `FinancialService`, `PayStationService` | `verify-payment` (`record-donation`), `rpc_get_public_donations`, `rpc_verify_personal_donation_history` | `donations`, `donations_2027`, `pending_orders`, `financial_ledger` | Masked donor list, `{ success, donation }`, personal donation array | Top 10 Hall of Fame, Thank You Cards, Central Finance Online Donation total |
| **Central Finance Treasury** | `CentralFinanceTab` + 10+ modals under `admin/finance/` | `CentralFinanceService`, `centralFinanceRules.ts`, `officialFinancialReport.ts` | `fn_finance_compute_metrics`, `rpc_finance_*` (`~20` RPCs), Edge `finance-documents` | `finance_*` (16 tables), `v_finance_authoritative_reg_collections` | Structured KPI object, paged ledger rows, signed preview URL | Homepage transparency cards/modals, Audit PDFs, Cash/Bank balance checks |
| **Digital Souvenir** | `SouvenirPage`, `SouvenirSubmitAndTrack`, `SouvenirStaffPortal`, `SouvenirManagementPortal` | `SouvenirService`, `souvenirMedia.ts`, `initSouvenirBook.ts` | Edge `souvenir-api`, `rpc_souvenir_*` | `souvenir_*` (26 tables), `souvenir-*` storage buckets | Public catalog, captcha challenge, signed upload URL, moderation workflow | Flipbook reader, Memory writing, Staff editorial inbox & notifications |
| **Committees & Gallery & CMS** | `HomePage`, `NoticeBoardPage`, `GalleryPage`, `AboutContactPage` | `CommitteeService`, `AboutContactService`, `AppStore` | `rpc_get_public_committee_directory`, `rpc_admin_bulk_import_committee_members`, table RLS CRUD | `organizing_committees*`, `about_contact_content`, `notices`, `gallery_media`, `inquiries` | Bilingual CMS JSON & sanitized member arrays | Public contact details, Committee showcase, Inquiry pipeline |
| **User Access & Audit** | `UserAccessManagementTab`, `AuditHistoryTab`, `RoleLoginPage` | `UserManagementService`, `SupabaseService`, `authSync.ts` | `rpc_get_unified_system_users`, `rpc_create_system_user`, `rpc_set_user_password`, Edge `admin-audit` | `admin_accounts`, `staff_accounts`, `admin_audit_logs`, `admin_audit_history` | User directory with roles/statuses + signed/HMAC audit entries | Admin portal login, scanner login, forced password reset, multi-tab logout |

### 11.2 Critical Contract Sensitivity (What Breaks on Naive Changes)
1. **PostgreSQL Column-Name & Alias Sensitivity:** `registrations_2027`, `guardian_registrations_2027`, and `v_finance_authoritative_reg_collections` drive camelCase/snake_case mappers in `supabase.ts`, `guardianBookingsView.ts`, `idCardStore.ts`, and `centralFinanceService.ts`. Removing or renaming fields like `card_serial_number`, `guardian_qr_token`, `last_class_attended`, or `qr_token` inside public RPCs requires explicit **projection scoping** rather than blind column removal so authorized ID Card & Scanner flows still receive `last_class_attended` & `card_serial_number`.
2. **Revoking `rpc_lookup_ticket` (`SEC-17`) Without Checking `secure-ticket-lookup`:** `SupabaseService.lookupVerifiedTicket()` relies on `secure-ticket-lookup` first; if an environment lacks `RATE_LIMIT_HMAC_SECRET` (`>= 32` chars), `secure-ticket-lookup` returns HTTP `503` and the frontend silently relies on `rpc_lookup_ticket`. Revoking `rpc_lookup_ticket` before ensuring `secure-ticket-lookup` is deployed & configured with all secrets will break **all** public ticket lookups!
3. **Altering `v_finance_authoritative_reg_collections` (`SEC-18`) Permission Model:** Once converted to `security_invoker = true` and `REVOKE SELECT FROM authenticated`, all Central Finance RPCs (`fn_finance_compute_metrics`, `rpc_finance_get_revenue_breakdown`, `rpc_finance_get_official_report_data`, `rpc_finance_get_account_history`) MUST remain `SECURITY DEFINER` owned by privileged DB role and gated by `finance_require_super_admin()` — otherwise `super_admin` Finance dashboards will fail with permission errors!
4. **Switching `student-photos` Bucket to Private (`SEC-14`):** `RegistrationRecord.photo_url` currently stores public storage URLs read directly by `<img>` tags in `TicketView`, `IdCardStore`, `AdminDashboard`, and SVG-to-Canvas PDF exporters. Making `student-photos` private without simultaneously switching read paths to Edge-minted signed URLs will break attendee photos and bulk PDF ID card rendering (`IdCardStore` pre-export validator!).

---

## 12. AUTHENTICATION AND SESSION BEHAVIOUR

### 12.1 Identity Providers & Multi-Table Architecture
**[IMPLEMENTED]** Authentication relies on **Supabase Auth (`auth.users`)** email/password sign-in paired with **three separate application authorization tables**:
1. **Portal Administrators (`public.admin_accounts`):** Linked via `auth_user_id UUID REFERENCES auth.users(id)`. Holds `role` (`super_admin`, `admin`, `moderator`, `finance_manager`, `registration_officer`), `status`, `is_locked`, `failed_attempts`, `must_change_password`.
2. **Event Venue Scanners (`public.staff_accounts`):** Linked via `auth_user_id`. Holds `EventStaffRole`, `department`, `permissions[]`, `status`, `assigned_manager_id`, `assigned_gate`, `must_change_password`.
3. **Souvenir Editorial Staff (`public.souvenir_staff`):** Linked via `auth_user_id` & `role_id` (`souvenir_roles`). Signs in **through** `souvenir-api` (`action = 'staff_login'`), which resolves `login_id` -> `auth_email`, checks `status = 'active'`, lockouts (`failed_login_attempts >= 5` -> 15m lock), `expires_at`, and authenticates via Supabase `signInWithPassword` returning the JWT session.

### 12.2 Login, Username Resolution & Non-Production Dev Bypass
- **Username / Alias Support:** Users may enter a plain username or `@username`. `SupabaseService.loginAdmin()` and `EventStore.authenticateStaff()` invoke `rpc_resolve_login_email(p_identifier, p_portal)` to map username to internal Supabase Auth email before calling `supabase.auth.signInWithPassword()`.
- **Portal Isolation:** Passing `targetRole` enforces that non-`super_admin` users can only log into their assigned portal slug (`/dashboard/finance`, `/dashboard/registration`, etc.). `super_admin` may enter and switch across all portals. Login audit telemetry failure (`admin-audit`) is intentionally **non-fatal** (`supabase.ts:2651-2658`).
- **Dev Bypass Flag (`isDevTestBypassAllowed()`):** Controlled via `!import.meta.env.PROD && import.meta.env.VITE_ENABLE_TEST_BYPASS`. Production builds strip/disable test credential bypass paths (`vercel.json` / Vite PROD checks), **except** legacy `effectiveAdmin` fallback object in `AdminDashboard.tsx:422` remains in source code behind `shouldShowLoginPage` (`SEC-12`).

### 12.3 Session Persistence, Expiration & Cross-Tab Synchronization
- **Supabase Auth Storage:** Persisted in `localStorage` under custom storage key `'plscf_supabase_auth'` (`supabase.ts`).
- **Legacy / Active Client Profile Caching (`SEC-22`):**
  - `EventStore.getActiveStaffSession()` (`eventStore.ts:412-417`) unconditionally writes `localStorage['plscf_test_staff_session']` with full staff profile and `STAFF_SESSION_TTL_MS` (**8 hours**) on every session restore, even in production!
  - `SupabaseService.loginAdmin()` restricts writing `plscf_test_admin_session` (`24-hour` `ADMIN_SESSION_TTL_MS`) behind `isDevTestBypassAllowed()`.
- **Multi-Tab Logout (`authSync.ts`):** Uses `BroadcastChannel('plscf_auth_sync')` + `localStorage['plscf_auth_sync_event']` fallback with per-tab IDs so clicking Logout in one tab logs out `AdminDashboard` / `ScannerPortal` across all open tabs.
- **Expiration & Revocation (`SEC-23`):** `UserManagementService` supports `rpc_revoke_user_sessions` (plus lockout/deactivation `rpc_manage_user_status`). However, direct PostgREST queries using an already-issued JWT remain valid until JWT expiry unless SQL helper functions (`current_admin_role()`, `current_event_staff_role()`) explicitly enforce `status = 'ACTIVE' AND NOT is_locked`.

### 12.4 Route Protection, Forced Password Change & Account Recovery
- **Admin UI Gate (`AdminDashboard.tsx:1863`):** `shouldShowLoginPage = !adminSession || (isAdminGateRoute && !isAuthorizedForPortal)`. Unauthorized authenticated roles hit `AccessDeniedGate.tsx` (`403 Forbidden`) with options to jump to their authorized portal or switch account.
- **Temporary Passwords:** Accounts created with `must_change_password = true` are intercepted post-login by `ForcePasswordChangeGate.tsx`, calling `rpc_complete_forced_password_change`. Minimum length enforced is **6 characters** (`SEC-11`).
- **Account Recovery:** No self-service email "Forgot Password" reset UI exists for admins/staff; password resets are executed administratively by `super_admin` (`rpc_set_user_password`), which explicitly blocks altering the immutable protected super-admin record (`SUPER_ADMIN_IMMUTABLE`, `20270316:358`, `SEC-11`).

---

## 13. EXISTING SECURITY AUDIT CONTEXT

### 13.1 Reconciliation Against Historical Audit Documents (Pre-Hardening vs Current Code)
Two earlier audit documents in `docs/` describe states that have **partially or fully changed** in subsequent May–June 2027 commits and migrations:

| Historical Document Finding | Documented Claim | Current Repository Verification Status | Classification |
| :--- | :--- | :--- | :--- |
| **`BUG-CRIT-01`** (`12_KNOWN_ISSUES`) | `AppStore.saveFeeSettings()` local-only split-brain | Resolved via `GovernanceSettingsService` calling `rpc_get_public_governance_settings` & `rpc_update_portal_governance_settings` (`20270320`, `20270411`). | **Already addressed** (in core flow) |
| **`BUG-CRIT-02`** (`12_KNOWN_ISSUES`) | Hardcoded `parentFee = 1500` in `rules.ts` vs `500` DB | `rules.ts:368-371` now reads dynamic `feeSettings.parentFee ?? 500`. *(However `PaymentModal.tsx:79` still retains `?? 1500` fallback if nullish.)* | **Already addressed** (residual fallback at `PaymentModal.tsx:79`) |
| **`BUG-CRIT-03`** (`12_KNOWN_ISSUES`) | Non-`super_admin` logins blocked by `admin-audit` 403 | `SupabaseService.loginAdmin` (`supabase.ts:2651-2658`) now catches `recordAuditLog` errors as non-fatal and keeps verified session. | **Already addressed** |
| **`SEC-CRIT-01..05`** (`12_KNOWN_ISSUES`) | `rpc_admin_get_registrations`, `rpc_delete_registration`, `manual_*`, audit tables open to `anon` | Migration `20270322` revoked `PUBLIC, anon` grants and added role checks (`current_admin_role()`), except `SEC-25` authenticated staff audit `INSERT` policy and `SEC-08`/`SEC-17` regressions remain. | **Already addressed** (`anon` vectors fixed; follow-on issues tracked as `SEC-08`/`SEC-17`/`SEC-25`) |
| **`BUG-FUNC-01..10`** (`12_KNOWN_ISSUES`) | Manual `current_student_ids`, donation bounds (`200` BDT), Header register link (`BUG-FUNC-06`), `paymentEnabled` UI (`BUG-FUNC-08`), client-only eligibility (`BUG-FUNC-09`), `delete_registration` cleanup (`BUG-FUNC-10`) | Donation floor `200` BDT fixed (`20270413`, `DonationPage.tsx:394`). Remaining items (`Header.tsx:76` category check gap, `DonationPage.tsx:837` international CTA gap, `RegistrationPage.tsx:383` optional donation checks `isDonationOpen`, `BUG-FUNC-02/08/09/10`) are partially fixed or remain open. | **Partially supported** |
| **Venue Desk <-> Central Finance Disconnect** (`VENUE_REGISTRATION_CENTRAL_FINANCE_INTEGRATION_AUDIT.md`) | Manual Cash missing from Central Finance; Manual bKash/Bank misclassified as PayStation | Migrations `20270603`–`20270606` added `fn_post_manual_financial_to_central_finance` (`MANUAL_CASH`, `MANUAL_BKASH`, `MANUAL_BANK`), `HCS-*` auto-posting, `v_finance_authoritative_reg_collections`, and historical backfill (`20270604`), resolving the disconnect while introducing `SEC-18`. | **Already addressed** (remediation caused `SEC-18`) |

---

### 13.2 Priority Security Findings — Exhaustive 14-Point Evaluation (`SEC-08`, `SEC-17`, `SEC-18`, `SEC-09`)

#### SEC-17 — Unauthenticated PII, Unmasked Male Phone, Unpaid Status & Secret `qr_token` Leak in `rpc_lookup_ticket`
1. **Original Finding ID & Severity:** `SEC-17` — **Critical**.
2. **Business Functionality Involved:** Public Ticket & Thank You Card retrieval (`/find-ticket`, `/ticket/:id`, QR deep-link fallback).
3. **Intended Legitimate Behaviour:** Verified attendees/donors look up their own confirmed registration/donation pass using Registration/Donation ID + matching 11-digit registered mobile number (with female phone masking) via rate-limited Edge endpoint.
4. **Existing Implementation Context:** `SupabaseService.lookupVerifiedTicket()` (`supabase.ts:1710-1755`) calls `secure-ticket-lookup` Edge Function first, then **falls back** to `supabase.rpc('rpc_lookup_ticket', ...)`. Migration `20270521000000_enforce_female_mobile_masking_in_ticket_lookup.sql:47-288` re-created `rpc_lookup_ticket` `SECURITY DEFINER`, granted `EXECUTE TO anon, authenticated, service_role`, omitted rate limits, permitted ID-only lookup (`p_mobile = ''`), allowed 6-digit phone suffix matching, omitted `payment_status = 'paid'` / `registration_approval_status = 'approved'` filters, exposed unmasked male phones (`mask_mobile_for_id_card`), and returned raw `qr_token` / `guardian_qr_token`.
5. **Repo Match & Classification:** **Supported by current repository evidence**.
6. **Compensating Controls:** Primary UI hits `secure-ticket-lookup` Edge Function (enforces HMAC IP/target rate limits via `RATE_LIMIT_HMAC_SECRET`, exact 11-digit phone + ID validation, female phone masking). Does NOT stop direct `/rest/v1/rpc/rpc_lookup_ticket` calls.
7. **Potential Business Impact:** Bulk scraping of student/minor names, photos, unmasked male phones, payment amounts, and cloning of all `qr_token` gate/meal passes.
8. **Features Broken If Fixed Blindly:** Revoking `rpc_lookup_ticket` without confirming `secure-ticket-lookup` is deployed and holds `RATE_LIMIT_HMAC_SECRET` (>= 32 chars) and `SUPABASE_SERVICE_ROLE_KEY` will break `/find-ticket` and deep-link fallback; similarly, removing mobile fallback in `TicketLookupModal` when users forget Registration ID breaks phone-only UX unless `secure-ticket-lookup` supports the exact verified search contract.
9. **Recommended Defensive Remediation Principles:** Immediately revoke `rpc_lookup_ticket` from `PUBLIC, anon, authenticated` (`GRANT` to `service_role` only); route all public lookups strictly through `secure-ticket-lookup`; enforce full phone verification + rate limiting + never expose `qr_token` on unverified/unpaid lookups.
10. **Required Frontend Compatibility Changes:** Remove `rpc_lookup_ticket` client fallback in `supabase.ts` once `secure-ticket-lookup` covers all verified ID+mobile & guardian cases; ensure `TicketLookupModal` surfaces friendly rate-limit (`429`) and phone-required messages.
11. **Required Backend Compatibility Changes:** Ensure `secure-ticket-lookup` cleanly handles Student ID / Guardian ID / card serial / `last_class_attended` deep links needed by `App.tsx:450-545`.
12. **Required Database Compatibility Changes:** `REVOKE ALL ON FUNCTION public.rpc_lookup_ticket(TEXT, TEXT) FROM PUBLIC, anon, authenticated; GRANT EXECUTE ... TO service_role;` (or enforce `service_role`/staff JWT check inside function).
13. **Regression Tests Required:** Test anonymous PostgREST call to `rpc_lookup_ticket` rejected (`401/403`); test `secure-ticket-lookup` succeeds with paid ID+11-digit phone, masks female phones, blocks unpaid registrations, returns `lastClassAttended` for alumni, and rate-limits after threshold.
14. **Remaining Uncertainty:** Live Supabase secret presence (`RATE_LIMIT_HMAC_SECRET`) and production error rate of `secure-ticket-lookup` cannot be observed offline (**[INFERRED / UNVERIFIED RUNTIME]**).

---

#### SEC-18 — Active `registrations_2027` RLS Bypass via Default-Invoker View `v_finance_authoritative_reg_collections`
1. **Original Finding ID & Severity:** `SEC-18` — **Critical**.
2. **Business Functionality Involved:** Central Finance revenue & collection drilldown (`FinanceRevenueBreakdown`, Official Report RPCs, registration collection details).
3. **Intended Legitimate Behaviour:** Only `super_admin` viewing `CentralFinanceTab` should query full paid registration & guardian collection totals and individual payment/transaction references via `finance_require_super_admin()`-protected RPCs.
4. **Existing Implementation Context:** `20270603010000_central_finance_venue_metrics_and_drilldown.sql:31-163` created `public.v_finance_authoritative_reg_collections` over `registrations_2027`, `guardian_registrations_2027`, and `manual_registrations` **without** `WITH (security_invoker = true)` and granted `SELECT ... TO authenticated, service_role`. Unlike `public.registrations` (`20270404:67`), this view runs with view-owner privileges, bypassing underlying RLS.
5. **Repo Match & Classification:** **Supported by current repository evidence**.
6. **Compensating Controls:** `GRANT` excludes `anon`, and frontend components do not query `v_finance_authoritative_reg_collections` directly (they call `rpc_finance_*`). However, *any* `authenticated` JWT (e.g., volunteer souvenir staff or gate staff) can hit `/rest/v1/v_finance_authoritative_reg_collections`.
7. **Potential Business Impact:** Full read dump of every paid attendee and guardian (names, unmasked mobile numbers, fees, PayStation/manual transaction references, approver names) by low-privilege accounts.
8. **Features Broken If Fixed Blindly:** Changing permissions blindly without verifying `SECURITY DEFINER` ownership of `fn_finance_compute_metrics`, `rpc_finance_get_revenue_breakdown`, `rpc_finance_get_registration_collection_details`, `rpc_finance_get_official_report_data` (`20270605`), and `rpc_get_financial_transparency_summary` (`2027060301`) would break Central Finance and Homepage public financial summary totals!
9. **Recommended Defensive Remediation Principles:** Set `ALTER VIEW public.v_finance_authoritative_reg_collections SET (security_invoker = true);` AND `REVOKE ALL ... FROM PUBLIC, anon, authenticated; GRANT SELECT ... TO service_role;` while verifying all reader functions are `SECURITY DEFINER` owned by a role with underlying table read privileges and enforce internal `finance_require_super_admin()` (except public transparency summary).
10. **Required Frontend Compatibility Changes:** None (verified zero client `.from('v_finance_authoritative_reg_collections')` calls).
11. **Required Backend Compatibility Changes:** None in Edge Functions.
12. **Required Database Compatibility Changes:** Alter view options (`security_invoker = true`), revoke `authenticated` direct `SELECT`, verify `SECURITY DEFINER` search_path and caller checks on all calling `rpc_finance_*` functions.
13. **Regression Tests Required:** Test authenticated low-privilege (`GATE_STAFF` / `souvenir_staff` / `registration_officer`) query to `/rest/v1/v_finance_authoritative_reg_collections` fails; verify `super_admin` Central Finance KPIs, 16-section report, drilldowns, and `rpc_get_financial_transparency_summary` render unchanged values.
14. **Remaining Uncertainty:** Live PostgreSQL view owner role (`postgres` vs custom owner) and whether `2027060301` ran cleanly in production DB (**Requires runtime confirmation**).

---

#### SEC-08 — Staff Impersonation & RBAC Bypass via Unbound `p_staff_id` in `rpc_verify_and_approve_service`
1. **Original Finding ID & Severity:** `SEC-08` — **Critical**.
2. **Business Functionality Involved:** Legacy database RPC for verifying QR tokens and approving Gate / Breakfast / Lunch / Dinner / Dress services.
3. **Intended Legitimate Behaviour:** Only an active authenticated staff member bound to `auth.uid()` matching the authorized department (or `SUPER_ADMIN` staff) can mark food/kit/gate redemptions.
4. **Existing Implementation Context:** `20270105000000:97-158` created `rpc_verify_and_approve_service(p_token_or_id, p_department, p_staff_id, p_notes)` checking `WHERE id = p_staff_id` with zero check against `auth.uid()`. `20270322000000:1605-1608` created its hardened replacement `verify_student_token_for_department` (`p_staff_auth_id = auth.uid()`), **yet explicitly retained `GRANT EXECUTE ... TO authenticated` on `rpc_verify_and_approve_service`**!
5. **Repo Match & Classification:** **Supported by current repository evidence**.
6. **Compensating Controls:** Current React scanner components (`GateScannerModule`, `FoodScannerModule`, `DressScannerModule` -> `EventStore`) do **not** call `rpc_verify_and_approve_service` directly — they call `rpc_confirm_gate_event` / `rpc_confirm_food_distribution` / `verify_student_token_for_department` / `verify-student-id`. Direct PostgREST callers bypass UI completely.
7. **Potential Business Impact:** Any low-privilege authenticated user (e.g., souvenir staff or compromised tablet account) can pass an active `SUPER_ADMIN` `staff_accounts.id` and exhaust all attendees' meal/dress/gate entitlements across all departments.
8. **Features Broken If Fixed Blindly:** Low-to-zero UI breakage if `src/` has zero active callers (verified `steps/514` `eventStore` does not invoke it), EXCEPT any external script or uninspected cached legacy client calling `rpc_verify_and_approve_service` would fail if simply dropped.
9. **Recommended Defensive Remediation Principles:** Immediately `REVOKE ALL` from `PUBLIC, anon, authenticated` (keep `service_role` only or drop legacy RPC if confirmed unused in DB logs), OR bind `v_staff.auth_user_id = auth.uid()` + `SET search_path = public, pg_temp` inside its body (`SEC-02`).
10. **Required Frontend Compatibility Changes:** None expected (confirm zero references to `rpc_verify_and_approve_service` in bundle; keep `verify_student_token_for_department` / `rpc_confirm_*`).
11. **Required Backend Compatibility Changes:** None.
12. **Required Database Compatibility Changes:** `REVOKE` / harden `rpc_verify_and_approve_service` in a transactional migration.
13. **Regression Tests Required:** Negative test: authenticated non-staff / different-department user calling `rpc_verify_and_approve_service` rejected; Positive test: active `FoodScanner`, `GateScanner`, `DressScanner` flows (`rpc_confirm_*`) unaffected.
14. **Remaining Uncertainty:** Whether any legacy external scanner APK/bookmark or production SQL trigger calls `rpc_verify_and_approve_service` (**Requires runtime confirmation** via `pg_stat_statements`).

---

#### SEC-09 — Unauthenticated Payment Status Oracles, `pending_orders` Mutation & Donation Binding Bypass
1. **Original Finding ID & Severity:** `SEC-09` — **High**.
2. **Business Functionality Involved:** PayStation status checking, public interrupted checkout recovery (`PaymentRecoveryBanner`), failed payment outcome logging, and donation verification (`DonationPage` / `verify-payment`).
3. **Intended Legitimate Behaviour:** Anonymous public customers who paid or cancelled can safely verify their *own* order and recover tickets, admins can query raw transaction statuses, and valid paid donations promote cleanly once.
4. **Existing Implementation Context (`verify-payment/index.ts`):**
   - `transaction-status-v1/v2` (`L503-547`): Zero auth check; acts as open PayStation proxy using merchant credentials.
   - `check-recovery-status` (`L555-685`): Takes only raw `invoice_number` (guessable `Math.random()` format, `SEC-29`), leaks `is_superseded_by_later_paid` / `failure_reason`, triggers DB mutations.
   - `record-payment-outcome` (`L692-774`): Overwrites unpaid `pending_orders.gateway_status` & `payment_failure_reason` (`<= 400` chars) unauthenticated using only `invoice_number`.
   - `record-donation` (`L401-498`): When `invoice_number` is omitted (`L422`), `loadPendingOrderBinding()` returns `null`, bypassing `isCrossEnvironmentOrder`, `order_type === 'donation'`, and `promoted_registration_id` idempotency; `rpc_record_donation` (`2027040202`) checks `donations.transaction_id` uniqueness, **not** `registrations_2027.transaction_id`.
5. **Repo Match & Classification:** **Supported by current repository evidence**.
6. **Compensating Controls:** `PAYSTATION_ALLOW_PAYMENT_FINALIZATION` + server PayStation verification prevents faking unpaid transactions into `paid`; `record-payment-outcome` explicitly blocks downgrading `status === 'paid'`.
7. **Potential Business Impact:** Invoice enumeration / PayStation oracle abuse, poisoning `PendingPaymentsPanel` failure notes, and theoretical cross-flow replay (`trx_id` from registration submitted without `invoice_number` to `record-donation`).
8. **Features Broken If Fixed Blindly:** Requiring full Supabase user login for `check-recovery-status`, `record-payment-outcome`, or `record-donation` would **break anonymous public registration recovery and public donations**!
9. **Recommended Defensive Remediation Principles:** Require Supabase Admin JWT on `transaction-status-v1/v2`; issue a stateless HMAC-SHA256 `recovery_token = HMAC(PAYMENT_SIGNING_SECRET, invoice_number)` during `initiate-payment`, append it to `callback_url` + return it to `PaymentModal`/`DonationPage`, and require it for `check-recovery-status` & `record-payment-outcome`; make `invoice_number` + matching `pending_orders(order_type='donation')` mandatory in `record-donation` (or query PayStation + cross-check `registrations_2027.transaction_id`).
10. **Required Frontend Compatibility Changes:** Persist `recoveryToken` returned by `initiate-payment` inside `plscf_pending_payment_session` and parse `recovery` param on callback return in `App.tsx`, `PaymentModal.tsx`, `DonationPage.tsx`, `PayStationService`.
11. **Required Backend Compatibility Changes:** Update `verify-payment` (`initiationHandler.ts`, `callbackUrl.ts`, `index.ts`) to mint/verify `recoveryToken`, lock `transaction-status-v1/v2` to admin JWT, enforce non-cross-table `transaction_id` check on `record-donation`.
12. **Required Database Compatibility Changes:** Update `rpc_record_donation` to reject `transaction_id` if already present in `registrations_2027` or `manual_registrations`.
13. **Regression Tests Required:** Test anonymous call to `transaction-status-v1/v2` -> `401`; test `check-recovery-status` / `record-payment-outcome` without valid HMAC `recoveryToken` -> `401/403`; test anonymous user completing PayStation return & recovery banner with valid `recoveryToken` -> succeeds cleanly; test cross-flow `trx_id` replay rejected -> `409`.
14. **Remaining Uncertainty:** In-flight user browsers holding old `plscf_pending_payment_session` in `localStorage` lacking `recoveryToken` during deploy transition (grace period fallback or cron reconciliation handles them!).

---

### 13.3 Complete 14-Point Matrix Evaluation for Remaining Audit Findings (`SEC-01`..`SEC-07`, `SEC-10`..`SEC-16`, `SEC-19`..`SEC-31`)

Every single finding carries: **(1) ID & Severity | (2) Business Feature | (3) Intended Behaviour | (4) Current Context | (5) Evidence Classification | (6) Compensating Controls | (7) Business Impact | (8) Breakage Risk If Fixed Blindly | (9) Remediation Principle | (10) Frontend Changes | (11) Backend Changes | (12) DB Changes | (13) Tests Required | (14) Uncertainty**.

- **`SEC-01` (High) — PostgREST `.or()` Filter Expression Injection**
  - (2) Souvenir `staff_login`/admin search (`souvenir-api/index.ts:1027,1444`), Admin/Student/Staff/Guest lookups (`supabase.ts:1179,1200`, `userManagementService.ts:674`, `studentIdStore.ts:622,695,742`, `staffCardService.ts:718`, `guestService.ts:268-285`).
  - (3) Match ID/name/login identifier cleanly.
  - (4) Raw user/caller inputs interpolated directly into `.or(...)` DSL strings; `souvenir-api:1027` uses `service_role` on unauthenticated `staff_login`! (`supabase.ts:2245` already sanitizes `safeId`/`safeToken` elsewhere.)
  - (5) **Supported by current repository evidence**.
  - (6) Non-empty PostgREST type checks limit impact on UUID columns; service-role call on `staff_login` exposes `souvenir_staff` lookup condition manipulation.
  - (7) Filter AST manipulation (`AND`/`OR` injection), matcher bypass, DoS parser failures.
  - (8) Overly strict regex rejecting valid emails (`+`, `.`, `_`, `@`), hyphenated IDs (`PLSCF-2027-...`), or Bangla UTF-8 names in Admin search breaks legitimate logins/searches!
  - (9) Enforce strict ASCII identifier allowlists (`staff_login`, `student_id`) and move multi-column free-text searches to parameterized PostgreSQL RPCs using `.ilike` inside PL/pgSQL (`'%' || escaped || '%'`).
  - (10) Strip PostgREST delimiters `,().` / `%_\` in `supabase.ts`, `userManagementService`, `studentIdStore`, `staffCardService`, `guestService`.
  - (11) Enforce identifier regex before `.or()` or use dedicated equality queries in `souvenir-api`.
  - (12) Optional search RPC if needed for UTF-8 safety.
  - (13) Unit tests with metacharacters `,`, `(`, `)` verifying valid `@` / Bangla queries pass & filter injection blocked.
  - (14) None.

- **`SEC-02` (Medium) — Legacy `SECURITY DEFINER` RPCs Missing `SET search_path`**
  - (2) `rpc_verify_and_approve_service` (`20270105:97`) & `rpc_verify_personal_donation_history` (`20270110:346`).
  - (3) Execute safely under definer privileges.
  - (4) Confirmed `sp=False` in `schema_complete_reconstructed.txt` (`20270105` & `20270110`); note additional legacy triggers/functions also omit `SET search_path`, though these two are `SECURITY DEFINER` reachable by `authenticated`/`anon`.
  - (5) **Supported by current repository evidence**.
  - (6) Supabase default schemas restrict arbitrary schema creation by `anon`/`authenticated`.
  - (7) Search-path shadowing risk if non-privileged schema objects become writable.
  - (8) Including `extensions` / `auth` omission could break `crypt()`/`auth.uid()` if needed (`SET search_path = public, auth, pg_temp` required where auth/crypto used).
  - (9) Pin `SET search_path = public, pg_temp` (and revoke `rpc_verify_and_approve_service`).
  - (10) None. (11) None. (12) `ALTER FUNCTION ... SET search_path`.
  - (13) Verify `pg_proc.proconfig` contains `search_path` and donation history query succeeds.
  - (14) Verify all `SECURITY DEFINER` functions in live `pg_proc` (**Requires runtime confirmation**).

- **`SEC-03` (Low) — Unescaped `LIKE`/`ilike` Wildcards in Search & Card Lookups**
  - (2) Admin search (`supabase.ts:1179,1200`), `staffCardService.ts:718`, `rpc_lookup_ticket` (`20270521:151`).
  - (3) Substring match on attendee/staff search.
  - (4) `%` and `_` passed unescaped into patterns.
  - (5) **Supported by current repository evidence**.
  - (6) Pagination limits & admin auth on admin tables (except `rpc_lookup_ticket` per `SEC-17`).
  - (7) Pattern amplification / full scan latency.
  - (8) Escaping `%` inside UI strings incorrectly could break partial prefix searches if double-escaped.
  - (9) Escape `\`, `%`, `_` consistently in search helper and add min query length (`>= 2` chars).
  - (10) Update search sanitization helper. (11) Same in Edge lookups. (12) Escape in SQL RPCs.
  - (13) Search queries containing `%` match literal `%` rather than all rows.
  - (14) Query latency on live dataset size.

- **`SEC-04` (High) — Content Security Policy (CSP) Permits `script-src 'self' 'unsafe-inline'`**
  - (2) Platform-wide browser script execution containment (`vercel.json:7`, `public/_headers:2`, `index.html:9`).
  - (3) Allow SPA modules + Fontshare fonts + PayStation frames/endpoints without inline scripts.
  - (4) Vite builds ES module `<script type="module" src="...">`, yet all 3 CSP configs retain `'unsafe-inline'` in `script-src`.
  - (5) **Supported by current repository evidence**.
  - (6) `DOMPurify` (`dompurify@3.4.17`) + React escaping prevent typical injection sinks.
  - (7) Removes CSP last-line XSS protection for admin/staff sessions.
  - (8) Removing `'unsafe-inline'` blindly **breaks any injected JSON-LD `<script type="application/ld+json">` or third-party browser extension/inline handler or Vite preamble in dev**, and strict `style-src` removal breaks Tailwind/Fontshare/turn.js inline styles!
  - (9) Audit `index.html` for inline scripts (`ld+json` is safe non-executable MIME type, verify hashes if script needed); remove `'unsafe-inline'` from `script-src` while keeping documented `style-src` rules and testing turn.js (`initSouvenirBook.ts`).
  - (10) Ensure zero inline `<script>` JS execution in `index.html` & React components. (11) None. (12) None.
  - (13) Full E2E click-through of Registration, PayStation redirect, ID Card PDF export, Scanners, and turn.js Flipbook with strict CSP + zero console CSP violations.
  - (14) Whether Vercel Edge injects any inline analytics/toolbar scripts in production (**Requires runtime confirmation**).

- **`SEC-05` (Medium) — Unescaped XML Interpolation in Staff ID Card SVG Export (`renderStaffCardSvg`)**
  - (2) Operational Staff Duty Card printing/SVG download (`StaffCardManagementTab.tsx:1250`).
  - (3) Generate downloadable/printable SVG card displaying staff name, designation, mobile, dept, QR.
  - (4) Unlike `guestCardTemplate.ts:11-19` (`escapeXml()`), `staffCardTemplate.ts:14-79` interpolates raw strings directly into SVG markup.
  - (5) **Supported by current repository evidence**.
  - (6) Only `super_admin` accesses `staffCardManagement` tab (`PORTAL_ROLE_CONFIGS`).
  - (7) Malformed XML breaks SVG export; crafted staff names run scripts if downloaded `.svg` opened directly in browser.
  - (8) Double-escaping pre-escaped data displays `&amp;` visually on printed ID cards.
  - (9) Reuse shared `escapeXml()` + `sanitizeSvg()` exactly like `guestCardTemplate.ts`.
  - (10) Update `staffCardTemplate.ts` & `staffCardGenerator.ts`. (11) None. (12) None.
  - (13) Export Staff card containing `&`, `<`, `>` -> renders literal characters safely without broken XML/script execution.
  - (14) None.

- **`SEC-06` (Medium) — Weak Server Regex HTML Stripping & Inconsistent Client Rich-Text Sanitization**
  - (2) Public Souvenir submissions & Editorial preview/reader (`souvenir-api:66`, `souvenirMedia.ts:469-534`, `SouvenirRichEditor.tsx:88,98`).
  - (3) Allow clean formatted prose headings/lists/paragraphs while stripping active HTML/CSS/tracking vectors.
  - (4) Server `stripDangerousHtml()` uses regex blacklists; editor `style`/`img` differs from `normalizeSouvenirBodyHtml()`; undo/redo sets `.innerHTML` directly.
  - (5) **Supported by current repository evidence**.
  - (6) Client `DOMPurify` runs in viewer paths (`SouvenirMagazineReader`).
  - (7) Tracking `<img src>` IP leaks, CSS UI overlay, bypassed markup stored in DB.
  - (8) Over-restrictive tag stripping breaks legitimate contributor formatting (lists, blockquotes, Bangla line breaks) or previously published rich Souvenir editions!
  - (9) Enforce uniform allowlist DOM sanitization (`DOMPurify`/AST parser) in `souvenir-api` on write AND undo/redo transitions in `SouvenirRichEditor`, keeping approved typography tags only (`p, b, i, strong, em, ul, ol, li, blockquote, br, h2, h3`).
  - (10) Sanitize inside `SouvenirRichEditor` undo/redo & unify `souvenirMedia.ts` policies. (11) Replace regex stripper in `souvenir-api`. (12) Optional migration scrub of already stored submissions.
  - (13) Submit XSS/tracking payloads via raw API POST & editor undo/redo; confirm benign Bangla HTML preserves intact.
  - (14) Whether live published `souvenir_submissions` rely on `style`/`img` attributes (**Requires runtime confirmation**).

- **`SEC-07` (Medium) — Unneutralized CSV Formula Injection (`CWE-1236`) in Financial Transparency Exports**
  - (2) CSV financial report download (`FinancialService.generateFinancialReportCsv()` at `financialService.ts:594-628`, called in `FinancialTransparencyDashboard` & `AdminDashboard:5979`).
  - (3) Clean tabular CSV export of categories & expenses.
  - (4) Builds CSV lines manually via template string while `security.ts:formatCsvRow()` exists and is used in newer Central Finance exports.
  - (5) **Supported by current repository evidence**.
  - (6) None in `FinancialService` path.
  - (7) Public or admin Excel/Calc formula execution if description/vendor starts with `=`, `+`, `-`, `@`.
  - (8) Prefixing numeric BDT cells (`amount`) or negative numbers breaks Excel numeric summation! Only string fields or `=`, `+`, `@` (preserving valid numeric values) should use `formatCsvRow` cleanly.
  - (9) Replace manual CSV builder with `formatCsvRow()` from `src/utils/security.ts`.
  - (10) Refactor `financialService.ts:594-628` to reuse `formatCsvRow()`. (11) None. (12) None.
  - (13) Unit test verifying formula prefix escaping + numeric columns & UTF-8 BOM integrity.
  - (14) None.

- **`SEC-10` (High) — Replayable 30m Captcha, Spoofable IP Rate Limit & Undefined `serviceKey` in `souvenir-api`**
  - (2) Souvenir anti-spam protection & Staff Login brute-force protection (`souvenir-api:259,280,472,1017,1043` + `20270522`).
  - (3) Ensure human submission / upload throttling and reliable staff login fallback key handling.
  - (4) Code analysis confirms: (a) captcha HMAC `${answer}:${issuedAt}` has no nonce & 30m reuse window; (b) `x-forwarded-for` first token is spoofable; (c) line `1043` references undeclared `serviceKey`; AND crucially (d) **`20270522000000_souvenir_disable_captcha_challenge.sql` set `require_captcha_challenge = false`**, meaning CAPTCHA enforcement itself is turned off by default unless re-enabled in DB!
  - (5) **Supported by current repository evidence** (code mechanics confirmed; runtime toggle **Requires runtime confirmation**).
  - (6) `souvenir_submissions` carries `submission_fingerprint` deduplication & `staff_login` locks accounts after 5 failed attempts (`failed_login_attempts`).
  - (7) Automated spam floods if CAPTCHA replay/disabled; `ReferenceError` crash on line 1043 if env vars missing.
  - (8) Single-use nonces without refreshing UI challenge after validation error force user to re-type or get stuck; overly tight IP throttle blocks shared college Wi-Fi / campus NAT!
  - (9) Fix `serviceKey -> serviceRoleKey` typo; store single-use server nonce/challenge IDs consumed on attempt (auto-refresh on failure); use dedicated `RATE_LIMIT_HMAC_SECRET` and campus-friendly login_id + DB lockout counters; review re-enabling `require_captcha_challenge`.
  - (10) Refresh CAPTCHA challenge automatically in `SouvenirSubmitAndTrack` on submit/error. (11) Update `souvenir-api` CAPTCHA & line 1043. (12) Captcha nonce table/column + toggle `souvenir_settings`.
  - (13) Test CAPTCHA replay fails (`400`), valid solve succeeds once, login rate limits per `login_id` without crashing.
  - (14) Live value of `souvenir_settings.require_captcha_challenge` and Edge `SUPABASE_ANON_KEY` presence (**Requires runtime confirmation**).

- **`SEC-11` (Medium) — 6-Char Password Minimum & Non-Rotatable Super-Admin Lockout**
  - (2) Portal password reset & forced temporary password change (`ForcePasswordChangeGate.tsx:35`, `userManagementService.ts:532`, `20270316:358`).
  - (3) Protect primary Super Admin from deletion/hijack while ensuring strong passwords for all staff.
  - (4) Minimum length is `6` characters cleanly enforced; `SUPER_ADMIN_IMMUTABLE` blocks changing protected super-admin password via `rpc_set_user_password`.
  - (5) **Supported by current repository evidence**.
  - (6) Supabase Auth dashboard allows admin password changes out-of-band; `admin_accounts.is_locked` & `souvenir_staff` lockout mitigate online brute force.
  - (7) Weak staff passwords vulnerable to credential stuffing; inability to rotate main Super Admin password inside app during incident.
  - (8) Enforcing `>= 12` chars retroactively logs/locks out existing staff with 6-char temporary passwords or breaks tests asserting 6-char behavior unless migration handles existing accounts gracefully!
  - (9) Enforce `>= 12` chars for *new* passwords & forced resets (`ForcePasswordChangeGate`), add Supabase Auth MFA/TOTP for executive roles, and allow audited self-rotation via `supabase.auth.updateUser` re-auth.
  - (10) Update validation UX in `ForcePasswordChangeGate` & `UserAccessManagementTab`. (11) Align `souvenir-api` min length. (12) Update `rpc_set_user_password` / `rpc_complete_forced_password_change` + relax `trg_protect_immutable_super_admin_auth` strictly for verified self-rotation (never deletion/demotion).
  - (13) Test existing staff sign-in still works, new 6-char rejected, >= 12-char succeeds. (Update unit tests asserting `<6` rule explicitly!)
  - (14) Supabase Auth dashboard minimum password setting (**Requires runtime confirmation**).

- **`SEC-12` (Low) — Synthetic `effectiveAdmin` UI Fallback & Dev Password Literal**
  - (2) `AdminDashboard.tsx:422,3063`, `eventStore.ts:437`, `PORTAL_ROLE_CONFIGS` (`src/types/index.ts:500`).
  - (3) Fail-closed rendering while logged out; local dev test login convenience.
  - (4) `effectiveAdmin` object only runs visually behind `shouldShowLoginPage = !adminSession || ...` at `L1863`; dev test password literal `[REDACTED_DEV_TEST_LITERAL]` is gated by `!env.PROD && isDevTestBypassAllowed()`. Note Vite strips `import.meta.env.PROD` branches in build or can still embed string literals depending on DCE.
  - (5) **Supported by current repository evidence**.
  - (6) `shouldShowLoginPage` returns early with login page before tab content renders.
  - (7) Low risk unless UI gate refactored unsafely; literal visible in source/dev bundles.
  - (8) Deleting `effectiveAdmin` without typing null-safe optional chains (`adminSession?.id`) in `AdminDashboard` JSX causes TypeScript compile errors!
  - (9) Refactor `AdminDashboard` JSX to require non-null `adminSession` sub-tree and externalize dev credentials via `.env.development.local`.
  - (10) Null-safe typing in `AdminDashboard.tsx`, clean literals from `src/types/index.ts`, `supabase.ts`, `eventStore.ts`, `ScannerPortal.tsx`. (11–12) None.
  - (13) `npm run build` compiles cleanly & logged-out visit to `/admin` renders login page with zero null exceptions.
  - (14) Whether `VITE_ENABLE_TEST_BYPASS` is `false`/unset in production Vercel (**Requires runtime confirmation**).

- **`SEC-13` (High) — Overly Permissive Wildcard `*.vercel.app` CORS Regex in `finance-documents`**
  - (2) Signed receipt/bank-statement URL generation (`supabase/functions/finance-documents/index.ts:15`).
  - (3) Serve short-lived signed URLs to authorized callers on official project origins.
  - (4) Regex `/^https:\/\/[a-z0-9-]+\.vercel\.app$/i` trusts *any* third-party Vercel site globally (verified `finance-documents/index.ts:15`).
  - (5) **Supported by current repository evidence**.
  - (6) Private document requests still require a valid `super_admin` JWT; public receipt requests still require `public_visibility = 'APPROVED_PUBLIC_PREVIEW'` + active Asia/Dhaka publication window.
  - (7) Cross-origin abuse of public preview endpoint & third-party site credentialed requests.
  - (8) Removing `*.vercel.app` abruptly **breaks Vercel Preview deployment testing** if preview URLs are not explicitly listed in `APP_ALLOWED_ORIGINS`!
  - (9) Remove blanket `*.vercel.app` regex; match exact project origins via `APP_ALLOWED_ORIGINS` + explicit project slug/production `plscf65.online`.
  - (10) None. (11) Update `finance-documents/index.ts` `isOriginAllowed()`. (12) None.
  - (13) Verify external `https://evil.vercel.app` origin receives `403`, while production & configured preview origin pass.
  - (14) Exact `APP_ALLOWED_ORIGINS` value configured in Supabase Edge Secrets (**Requires runtime confirmation**).

- **`SEC-14` (Medium) — Public `student-photos` Bucket & Unauthenticated Direct Storage Upload Policies**
  - (2) Applicant photo upload (`RegistrationPage` / `StudentPhotoStorageService`), offline payment slip upload (`payment-receipts`), Souvenir media uploads (`souvenir-*`).
  - (3) Allow legitimate public registrants/contributors to upload their own media cleanly without opening arbitrary bucket write/scrape access.
  - (4) `student-photos` set to `public = true` (`20270118`) with open public `INSERT` (`20270304:33`); `20270104:52` left public upload on `payment-receipts`; `2027050801:592` allows direct anon inserts under `submissions/%` across souvenir buckets.
  - (5) **Supported by current repository evidence** (pending check whether later policies dropped `20270104` policy in live DB).
  - (6) Extension checks exist; `IdCardStore` & `AdminDashboard` read `photo_url`.
  - (7) Unauthenticated storage quota exhaustion & enumeration/scraping of student/minor photos.
  - (8) Setting `student-photos` to `public = false` without re-architecting image URLs breaks `<img>` tags in `TicketView`, `RegistrationPage` preview, `AdminDashboard`, and SVG-to-Canvas `IdCardGenerator` (which expects CORS-readable URLs)!
  - (9) Issue short-lived signed upload URLs from validated Edge Functions (`verify-payment` upload ticket or `souvenir-api` post-CAPTCHA), disable direct anonymous table-bucket `INSERT`s, and plan signed read URLs or randomized unguessable UUID object keys (no sequential `PLSCF-2027-...` filenames!) for portraits.
  - (10) Update `StudentPhotoStorageService` & `TicketView`/`IdCardStore` if bucket turned private. (11) Add signed upload/read proxy or Edge minting. (12) Update `storage.objects` policies & bucket flags.
  - (13) Test registration upload -> preview -> payment -> TicketView & Admin bulk ID PDF ZIP export render portraits cleanly; test arbitrary anon Storage `POST` fails.
  - (14) Actual live policies on `storage.objects` in production (**Requires runtime confirmation**).

- **`SEC-15` (Medium) — Header Drift Across Configs & `/rest/v1/*` Same-Origin Proxy Rewrite**
  - (2) Hosting security headers & Supabase PostgREST routing (`vercel.json`, `public/_headers`, `vite.config.ts`, `index.html`).
  - (3) Consistent secure headers across CDN/static hosts + reliable Supabase connectivity.
  - (4) Verified directly: `vercel.json:11` omits PayStation in `connect-src` vs `public/_headers:2`; `vercel.json:23` sets `microphone=(self)` vs `microphone=()` in `_headers`/`vite.config.ts`; `vercel.json` rewrites `/rest/v1/:path*` to Supabase.
  - (5) **Supported by current repository evidence**.
  - (6) Both include `X-Frame-Options: DENY`, `nosniff`, HSTS, `frame-ancestors 'none'`.
  - (7) Policy inconsistency depending on host; same-origin `/rest/v1/*` shares cookie/origin scope with SPA.
  - (8) Dropping PayStation or font domains from CSP breaks redirect telemetry/fonts; removing `/rest/v1/*` rewrite breaks any code relying on relative `/rest/v1` proxy (check `VITE_SUPABASE_URL` — currently `supabase.ts` reads `VITE_SUPABASE_URL` directly so `/rest/v1/*` is mainly convenience/ISP bypass).
  - (9) Align single canonical CSP/`Permissions-Policy` across all 3 files and keep `microphone=()` unless audio recording requires mic; confirm owner need for `/rest/v1/*` proxy.
  - (10) Align config files. (11–12) None.
  - (13) Curl/inspect response headers on Vercel deployment + confirm Supabase & Souvenir audio (if mic needed on `/souvenir`) function cleanly.
  - (14) Owner requirement behind `/rest/v1/*` ISP workaround in Bangladesh (**Requires runtime confirmation**).

- **`SEC-16` (Medium) — Residual Permissive Committee Settings Policy & Unrevoked `anon` Grants**
  - (2) Organizing committee leadership directory (`organizing_committee_members`, `organizing_committee_settings`).
  - (3) Public sees sanitized committee roster (`rpc_get_public_committee_directory`); admin manages settings cleanly.
  - (4) `20270518:276-309` dropped permissive policies on `organizing_committee_members` and write policies on `organizing_committee_settings`, **omitting** `"organizing_committee_settings_select_all"` (`USING (true)`) and explicit `REVOKE ALL FROM anon`.
  - (5) **Supported by current repository evidence**.
  - (6) Settings table only stores UI display toggles (e.g., show phone/section settings), not attendee PII; member phone/email masking works via `rpc_get_public_committee_directory`.
  - (7) Minor internal metadata exposure & stale table grants.
  - (8) Revoking `SELECT` on `organizing_committee_settings` breaks `CommitteeService` if frontend queries the table directly instead of reading settings via `rpc_get_public_committee_directory()`!
  - (9) Verify `CommitteeService` public reads go exclusively through `rpc_get_public_committee_directory()` (confirmed `steps/502` `tables=[]` in `committeeService.ts` — it uses RPCs!), then drop `"organizing_committee_settings_select_all"` & `REVOKE ALL ... FROM PUBLIC, anon`.
  - (10) None (`committeeService.ts` uses RPCs). (11) None. (12) SQL `DROP POLICY` + `REVOKE ALL FROM anon`.
  - (13) Anonymous public homepage committee showcase loads cleanly; direct PostgREST `GET /rest/v1/organizing_committee_settings` fails for `anon`.
  - (14) None.

- **`SEC-19` (High) — Unauthenticated Attendee & Student PII Enumeration via `rpc_verify_student_qr` & `rpc_verify_student_id`**
  - (2) Pre-registration Student ID availability verification (`RegistrationPage`) & Scanner QR verification fallback (`supabase.ts:verifyStudentTicket`).
  - (3) Current students verify their Student ID validity (`AVAILABLE`/`USED`) before checkout; authenticated staff verify attendee QR passes.
  - (4) `rpc_verify_student_qr` (`20270519:951-1257`) is `anon`-executable and allows ID-only lookup when `p_token` is omitted/empty, exposing `fullName`, `photoUrl`, `batchName`, `currentClass`, `tShirtSize`, and serial numbers! `rpc_verify_student_id` (`20270404:7-58`) is `anon`-executable with zero rate limit and returns enrolled student full name & class.
  - (5) **Supported by current repository evidence**.
  - (6) `rpc_verify_student_qr` blocks 5-digit serial searches for non-staff callers (`L989`); `SupabaseService.verifyStudentTicket` passes tokens from scanners and falls back to authenticated Edge Function `verify-student-id`.
  - (7) Anonymous scraping of full student roster (`current_student_ids`) and all registered attendees' names/photos/classes by iterating sequential IDs (`PLSCF-2027-C...`, `PLSCF-2027-F...`).
  - (8) Revoking `rpc_verify_student_id` from `anon` **breaks online Current Student Registration** completely! Revoking `rpc_verify_student_qr` breaks `ScannerPortal` ONLY if `verify-student-id` Edge Function fails or if staff use offline token bypass.
  - (9) Revoke `rpc_verify_student_qr` from `anon` completely (staff-only authenticated via `verify-student-id` Edge or `verify_student_token_for_department`); keep `rpc_verify_student_id` wrapped inside a rate-limited Edge endpoint (or DB rate-limit + boolean `valid` + class only without returning full directory PII until confirmed, checking UX requirement with owner!).
  - (10) Switch `ScannerPortal` primary lookup to authenticated `verify-student-id` / `verify_student_token_for_department`. (11) Add rate limit + optional partial name masking in Student ID check. (12) Revoke `anon` on `rpc_verify_student_qr`.
  - (13) Test current student registration verifies active ID smoothly; test `anon` call to `rpc_verify_student_qr` fails (`401/403`).
  - (14) Whether college registration UX requires displaying pre-filled full `student_name` to anonymous student before checkout (**Requires owner confirmation**).

- **`SEC-20` (High) — Unrate-Limited 4-Digit Phone Suffix Brute-Force Exposing Donor History (`rpc_verify_personal_donation_history`)**
  - (2) Personal Donation History lookup inside `FinancialTransparencyDashboard` (`FinancialService`).
  - (3) Allow donors/registrants to verify their cumulative donation history without admin assistance.
  - (4) `20270110:346-441` grants `EXECUTE` to `anon`, lacks `SET search_path`, has zero rate limiting, and matches `right(phone, 4)` (10,000-keyspace) returning names, donation totals, payment methods, and `transaction_id`s.
  - (5) **Supported by current repository evidence**.
  - (6) Registration ID + matching suffix required (`p_registration_id` must be known).
  - (7) Automated 10,000-request script enumerates donor mobile suffix, financial history, and transaction references.
  - (8) Switching to full 11-digit match or CAPTCHA breaks users who expect 4-digit check unless UI helper prompt explicitly asks for full 11-digit mobile number!
  - (9) Revoke `anon` execute on RPC; move personal donation history into a rate-limited Edge Function (similar to `secure-ticket-lookup`) requiring 11-digit mobile verification (or `min 6+` suffix only behind strict IP+target rate limit with redacted trx details).
  - (10) Update `FinancialTransparencyDashboard` prompt to request registered 11-digit mobile & call Edge endpoint. (11) Add Edge action inside `secure-ticket-lookup` or dedicated handler. (12) Revoke `anon` + pin `search_path`.
  - (13) Confirm verified donor sees history; confirm >5 invalid attempts rate-limited (`429`) and direct PostgREST `anon` call denied.
  - (14) None.

- **`SEC-21` (High) — Git-Tracked Default Admin Seed Script & Local Plaintext Config Hygiene**
  - (2) Database admin seeding (`supabase/seed_test_admin.sql`), local configs (`.env`, `.env.local`, `xxxxx.txt`).
  - (3) Convenient local/staging setup without leaking production secrets or seeding default admin passwords in live databases.
  - (4) `supabase/seed_test_admin.sql` is git-tracked containing seed admin creds; `.env`/`.env.local` (git-ignored) and `xxxxx.txt` (untracked) exist locally in workspace root; `dist/assets/` has `sourcemap: false` (zero maps verified).
  - (5) **Supported by current repository evidence** (production account removal **Requires runtime confirmation**).
  - (6) `.env` files are git-ignored; `dist/` excludes sourcemaps.
  - (7) Risk of seeded default test admin surviving in production (`admin@gmail.com`) or accidental check-in of `xxxxx.txt`.
  - (8) Deleting `.env` locally breaks local `vite` dev server unless documented setup exists; deleting test seeds requires dev seed alternative.
  - (9) Remove `supabase/seed_test_admin.sql` from git tracking (rewrite/drop seed literals), audit live Supabase `auth.users` & `admin_accounts` for default test users, remove `xxxxx.txt`, rotate any exposed credentials, use secrets manager.
  - (10–11) None. (12) Verify production `auth.users`/`admin_accounts`/`staff_accounts` clean.
  - (13) Verify `.gitignore` covers temp note patterns; verify production admin login succeeds only with live org accounts.
  - (14) Whether `seed_test_admin.sql` was ever executed against production project `hnthoszbkhvygoowtvau` (**Requires runtime confirmation**).

- **`SEC-22` (High) — Unconditional `localStorage` Persistence of Active Staff Session & Plaintext PII**
  - (2) Scanner staff authentication (`EventStore.getActiveStaffSession`, `eventStore.ts:412-417`), form drafts (`RegistrationPage`, `PayStationService`, `AboutContactPage`).
  - (3) Maintain UX convenience across redirects/reloads without exposing staff authorizations or applicant PII on shared venue kiosks.
  - (4) `eventStore.ts:412-417` writes full `StaffAccount` JSON (role, permissions, department, gate) to `localStorage['plscf_test_staff_session']` even in production. `plscf_pending_payment_session` & `plscf_registration_draft` also remain in `localStorage`.
  - (5) **Supported by current repository evidence**.
  - (6) `SupabaseService.loginAdmin()` already guards `plscf_test_admin_session` behind `isDevTestBypassAllowed()`; `paystation.ts` clears session on explicit success (`App.tsx:839`).
  - (7) On shared college scanning tablets or if XSS occurs (`SEC-04`), staff identity metadata and recent applicants' phone numbers/photos linger on disk.
  - (8) Removing `localStorage` drafts blindly destroys **offline reload payment recovery** (`PaymentRecoveryBanner`) and causes form data loss when user clicks "Go Back" from PayStation!
  - (9) Delete `localStorage.setItem('plscf_test_staff_session', ...)` from `eventStore.ts:412-417` completely (rely on in-memory React state + Supabase JWT); store pending payment recovery using `invoice_number` + minimal non-PII recovery token or ephemeral `sessionStorage` scrubbed immediately on completion/logout.
  - (10) Refactor `eventStore.ts`, `paystation.ts`, `App.tsx`, `RegistrationPage.tsx`. (11–12) None.
  - (13) Test staff reload keeps Supabase Auth session without `plscf_test_staff_session` key; test PayStation return recovery banner still fires cleanly.
  - (14) None.

- **`SEC-23` (Medium) — Multi-Table Auth Hydration & JWT Revocation Latency on Direct DB Access**
  - (2) Role suspension/deactivation & session revocation (`authSync.ts`, `admin_accounts`, `staff_accounts`, `souvenir_staff`).
  - (3) Immediately block deactivated or expired admins/staff from accessing any DB table or RPC.
  - (4) Edge Functions (`admin-audit`, `verify-student-id`, `souvenir-api`, `finance-documents`) re-query DB active status on every call; however direct PostgREST queries remain permitted until short-lived JWT expires if SQL helpers cache or omit status checks (`current_admin_role()`, `current_event_staff_role()`).
  - (5) **Supported by current repository evidence** (JWT TTL **Requires runtime confirmation**).
  - (6) `rpc_revoke_user_sessions` exists (`20270305`); Edge Functions check `status`/`is_locked` dynamically.
  - (7) Deactivated employee can retain access for up to access-token TTL (typically 1h).
  - (8) Adding heavy joins on RLS helpers on high-traffic queries adds DB CPU latency unless indexed (`auth_user_id` indexes exist).
  - (9) Ensure `current_admin_role()` & `current_event_staff_role()` enforce `status = 'ACTIVE' AND NOT is_locked`, call `auth.admin.signOut()` server-side on revocation, use short JWT TTL.
  - (10) Force immediate client logout on invalid profile error. (11) Ensure `admin` user management triggers token revocation. (12) Verify/tighten SQL role helpers + indexes.
  - (13) Disable active test account -> confirm subsequent PostgREST RPC/SELECT fails immediately.
  - (14) Live Supabase JWT expiration setting (**Requires runtime confirmation**).

- **`SEC-24` (High) — Unauthenticated Reading-Progress IDOR & Arbitrary State Overwrite**
  - (2) Souvenir magazine bookmark memory (`souvenirService.ts:1350`, `20270512:64-137`).
  - (3) Remember last page flipped for returning readers.
  - (4) `rpc_souvenir_save_reading_progress` & `rpc_souvenir_get_reading_progress` are `anon`-executable accepting predictable `reg:*` / `staff:*` keys without verifying session ownership.
  - (5) **Supported by current repository evidence**.
  - (6) None on RPC inputs.
  - (7) Arbitrary overwrite/deletion of staff/registrant bookmarks & unbounded DB row growth.
  - (8) Breaking anonymous reader bookmarks upsets UX if not preserved via browser `localStorage` fallback!
  - (9) Keep anonymous magazine bookmarks strictly in browser `localStorage`; revoke `anon` from DB progress RPCs and key authenticated staff progress strictly on `auth.uid()` (`WHERE staff_id = current_souvenir_staff.id`).
  - (10) Update `souvenirService.ts` to read/write browser `localStorage` for anonymous visitors. (11) Optional Edge helper for logged-in staff. (12) Revoke `anon` + bind RPC to `auth.uid()`.
  - (13) Anonymous reader page flip saves & restores via reload in `localStorage`; anonymous DB RPC call fails cleanly.
  - (14) None.

- **`SEC-25` (High) — Audit Trail Forgery & Actor Impersonation via Permissive Audit Table INSERT Policies**
  - (2) Administrative security logs (`admin_audit_logs`, `admin_audit_history` in `20270322:2560,2581`).
  - (3) Tamper-evident logging of admin & staff actions tied to real authenticated actors.
  - (4) `admin_audit_logs_staff_insert` & `admin_audit_history_staff_insert` allow any authenticated staff/admin to `INSERT` via PostgREST with unconstrained `admin_id` / `admin_name` strings (`AdminDashboard` & `EventStore` still insert client-side audit rows too).
  - (5) **Supported by current repository evidence**.
  - (6) `admin-audit` Edge Function enforces `super_admin` + HMAC chain (`AUDIT_SIGNING_SECRET`), mitigating spoofing on Edge-routed calls.
  - (7) Compromised gate/meal staff member can fabricate audit logs blaming Super Admin.
  - (8) Dropping `INSERT` RLS blindly **breaks all frontend `EventStore.recordAuditHistory()` and `SupabaseService.recordAuditLog()` direct inserts** (making `loginAdmin` fail audit write or losing `AuditHistoryTab` entries)!
  - (9) Route all client audit writes through authenticated `SECURITY DEFINER` RPCs (`rpc_append_audit_log` / `rpc_append_audit_history` deriving `actor_id`, `actor_name`, `actor_role` strictly from `auth.uid()`!) or extend `admin-audit` Edge Function to allow authenticated staff/admin self-logged entries with server-resolved actor identity, then drop direct table `INSERT` RLS policies.
  - (10) Update `EventStore.recordAuditHistory` & `SupabaseService.recordAuditLog` to call verified RPC / Edge endpoint. (11) Optionally extend `admin-audit`. (12) Create actor-locked RPCs + drop permissive `INSERT` policies.
  - (13) Staff logs event -> DB records *true* staff `auth.uid()` identity regardless of forged payload; direct client `INSERT` into `admin_audit_logs` fails.
  - (14) None.

- **`SEC-26` (Medium) — Unauthenticated Student ID Reservation Lockout (`rpc_reserve_student_id` DoS)**
  - (2) Current student 15-minute checkout lock (`current_student_ids`, `20270310:275-331`).
  - (3) Temporarily hold a valid Student ID during active checkout so two siblings/students don't double-pay simultaneously.
  - (4) `rpc_reserve_student_id` allows `anon` direct calls with configurable `p_reservation_minutes` up to `120` minutes and no CAPTCHA or pending-order verification.
  - (5) **Supported by current repository evidence**.
  - (6) Cancelling modal releases reservation; `120`m ceiling avoids permanent lock.
  - (7) Automated script can lock all pre-loaded Student IDs for 2 hours, halting current student registrations.
  - (8) Removing reservation completely creates race condition where two concurrent checkouts pay for the same Student ID; requiring user login breaks public registration.
  - (9) Revoke `anon` direct execute on `rpc_reserve_student_id`; perform fixed `15`-minute reservation **atomically inside `verify-payment(initiate-payment)`** only after validating full registration payload and PayStation initiation!
  - (10) Remove pre-checkout `StudentIdService.reserveStudentId` call (or treat UI reservation state locally) and handle `STUDENT_ID_TEMPORARILY_RESERVED` error from `initiate-payment`. (11) Reserve inside `initiationHandler.ts`. (12) Restrict `rpc_reserve_student_id` to `service_role`.
  - (13) Legitimate student passes checkout; concurrent second attempt on same ID gets polite 15-minute busy message; anon direct PostgREST `rpc_reserve_student_id` fails.
  - (14) None.

- **`SEC-27` (Medium) — Anonymous Signed Storage Upload URL Factory Without CAPTCHA (`create_signed_upload`)**
  - (2) Souvenir contributor file attachment uploads (`souvenir-api:368-420`).
  - (3) Allow memory contributors to attach valid compressed photos, audio clips, or documents.
  - (4) Rate-limited only by spoofable XFF header (`40/hr`), without checking verified CAPTCHA or draft registration (`SEC-10` also notes `require_captcha_challenge = false` in `20270522`).
  - (5) **Supported by current repository evidence** (runtime flag **Requires runtime confirmation**).
  - (6) Mime/extension & size validation in upload factory; bucket kept private (`false`).
  - (7) Orphan file storage exhaustion in Supabase Storage.
  - (8) Requiring prior final submission before uploading breaks WYSIWYG preview while drafting; breaking uploads harms mobile UX.
  - (9) Bind upload factory to short-lived draft token / solved single-use CAPTCHA + strict daily storage budget & orphan file cleanup job.
  - (10) Send active challenge token / draft ID cleanly from `SouvenirSubmitAndTrack`. (11) Validate token in `create_signed_upload`. (12) Scheduled cleanup of unreferenced attachments > 24h old.
  - (13) Upload attachment inside valid draft succeeds; automated unverified call to `create_signed_upload` fails.
  - (14) Live `souvenir_settings.require_captcha_challenge` flag (**Requires runtime confirmation**).

- **`SEC-28` (Medium) — Originless State-Changing Payment Requests & Unauthenticated Callback Mutation Surface**
  - (2) `verify-payment/index.ts:229-234` CORS / `Origin` header dispatch across IPN vs browser actions.
  - (3) Accept PayStation server-to-server IPN callbacks (`POST` with no `Origin`) while restricting browser flows to official origins.
  - (4) Single `serve` entrypoint accepts no-Origin requests globally, exposing `record-payment-outcome`, `check-recovery-status`, and `transaction-status-*` to originless tools (`curl`/server proxies).
  - (5) **Supported by current repository evidence**.
  - (6) `verify-payment` core verifies live status with PayStation; IPN trusts no body amounts.
  - (7) Facilitates originless automation/oracle probing (amplifies `SEC-09`).
  - (8) Rejecting missing `Origin` globally across all of `verify-payment` **immediately breaks PayStation IPN webhooks and `pg_cron` reconciliation**!
  - (9) Segregate public IPN webhook endpoint (accepting no-Origin + live PayStation server re-verification) from browser actions (enforce strict allowlisted `Origin` + HMAC recovery tokens / Admin JWTs per `SEC-09`).
  - (10) None (browser always sends `Origin` automatically). (11) Split routing guards inside `verify-payment/index.ts` or separate functions. (12) Update `pg_cron` secret header verification if URL path changes.
  - (13) Originless `ipn` & cron (`x-reconcile-secret`) still succeed; originless `transaction-status-v1`/`record-payment-outcome` rejected cleanly.
  - (14) Exact IPN URL registered in live PayStation Merchant Dashboard (**Requires runtime confirmation** — must NOT break configured webhook URL!).

- **`SEC-29` (Medium) — Weak PRNG (`Math.random()`) for Invoices, Tokens, Registration IDs & Captcha**
  - (2) Invoice IDs (`paystation.ts`, `PaymentModal.tsx`, `DonationPage.tsx`), Pending Booking IDs, Guest/Staff Card tokens (`guestService.ts:381`, `staffCardService.ts:274`), Manual IDs (`manualRegistrationService.ts:429`), CAPTCHA operands (`souvenir-api:280`).
  - (3) Unpredictable tokens and collision-free operational identifiers.
  - (4) Despite `tokenGenerator.ts:23-39` implementing Web Crypto CSPRNG properly (`crypto.getRandomValues`), 8 other files still call `Math.random()`.
  - (5) **Supported by current repository evidence**.
  - (6) Main student/guardian `qr_token` generation (`tokenGenerator.ts` & PostgreSQL `20270607`) uses proper CSPRNG!
  - (7) Reduces invoice & guest/staff card token entropy (making `SEC-09` & brute-force guessing easier).
  - (8) Changing invoice prefix formats (`PLSCF27-*`, `INV-DON-*`) blindly could break regex validators in `callbackUrl.ts` (`^[A-Za-z0-9_-]{3,80}$`) or historical search patterns.
  - (9) Keep exact existing prefixes/lengths while replacing `Math.random()` with `crypto.getRandomValues()` (client helper `safeRandomCode`) & `crypto.randomInt()` / Web Crypto (Deno).
  - (10) Update 7 `src/` files to shared CSPRNG helper. (11) Update `souvenir-api:280`. (12) None.
  - (13) Token uniqueness & format tests (`npm test`) pass; IDs retain exact prefixes.
  - (14) None.

- **`SEC-30` (Medium) — Outdated & Unmaintained Static Vendor Scripts (`jQuery 3.6.0` & `turn.js` 2012)**
  - (2) Digital Souvenir 3D Magazine Reader (`public/assets/souvenir/vendor/`, `initSouvenirBook.ts`).
  - (3) Smooth interactive magazine page turning for public readers.
  - (4) Verified vendored static scripts `jquery.min.js` (`3.6.0`) and `turn.js` (`2012`) exist in `public/assets/souvenir/vendor/`.
  - (5) **Supported by current repository evidence**.
  - (6) Contained strictly to `/souvenir` reader; modern React (`19.0.1`), `dompurify@3.4.17`, etc., cover the rest of the SPA.
  - (7) Unpatched DOM manipulation library exposure (`3.6.0` behind `3.7.1+`; `turn.js` abandoned).
  - (8) Dropping `turn.js` without providing an equivalent CSS/React flipbook renderer breaks the core Souvenir reading experience! Upgrading jQuery to 3.7.x directly might expose `turn.js` deprecated jQuery APIs (`.size()`, `.andSelf()` if used).
  - (9) Short-term: Ensure strict `DOMPurify` sanitization on all content rendered into turn.js DOM containers and test upgrade to jQuery `3.7.1` (+ `jquery-migrate` if needed); Medium-term: migrate to maintained `react-pageflip` / StPageFlip React package.
  - (10) Replace/isolate inside `SouvenirPage.tsx` & `initSouvenirBook.ts`. (11–12) None.
  - (13) Desktop + mobile swipe/flip tests across Bangla multi-page Souvenir book, zoom, TOC jump, and bookmarking.
  - (14) Compatibility of `turn.js` calls under jQuery `3.7.1` without runtime check.

- **`SEC-31` (Low) — Client-Only File Magic-Byte Checks & `limit(20)` Recovery Supersession Truncation**
  - (2) Image/media uploads (`souvenirMedia.ts`, `fileValidation.ts`) and interrupted checkout recovery (`verify-payment/index.ts:608-612`).
  - (3) Reject forged/corrupted file types safely; avoid prompting returning users to re-pay if an already paid duplicate registration exists.
  - (4) Magic-byte inspection executes in browser JS; `check-recovery-status` queries only `.eq('payment_status', 'paid').limit(20)` before JS phone/name match!
  - (5) **Supported by current repository evidence**.
  - (6) Browser canvas re-compression (`imageCompressor.ts`, `validateAndCompressImage`) strips malicious payloads on client uploads.
  - (7) Direct API storage uploads bypass client magic-byte checks; once paid alumni registrations exceed 20 rows, `check-recovery-status` misses supersession detection for returning alumni!
  - (8) Strict server re-encoding breaks audio/PDF uploads (`souvenir-audio`, `souvenir-documents`, `finance-documents`) if routed blindly through image re-encoder.
  - (9) Validate file headers server-side on ingestion/signed upload completion & serve user downloads as `Content-Disposition: attachment`; fix `check-recovery-status:608` to query PostgreSQL indexed phone/student_id `.eq()` filter directly instead of `.limit(20)` JS filter!
  - (10) None. (11) Replace `.limit(20)` query in `verify-payment:608` with normalized `mobile_number` SQL filter + add Edge upload byte verification. (12) Ensure index on `registrations_2027(mobile_number, payment_status)`.
  - (13) Test supersession check with >25 seeded paid registrations; test uploading `.exe` renamed `.png` directly fails validation.
  - (14) Live row count in `registrations_2027` already likely exceeds 20 (**Requires runtime confirmation** — meaning `limit(20)` bug may already silently affect recovery!).

---

## 14. BUSINESS RULES THAT MUST BE PRESERVED

### NON-NEGOTIABLE BUSINESS INVARIANTS

Every security fix or architectural change **MUST** preserve the following validated platform behaviours:

1. **Zero-Login Public Enrollment (`[IMPLEMENTED]` + `[DOCUMENTED]`):** Alumni, current students (pre-verified by Student ID), donors, and souvenir contributors must be able to register, donate, retrieve tickets, browse the Souvenir/Committees/Transparency widgets, and submit memories **without creating or logging into an account**.
2. **Authoritative Server-Side Payment Truth (`[IMPLEMENTED]`):** Online payment confirmation MUST always flow through live PayStation `/transaction-status` verification inside the `verify-payment` Edge Function (`PAYSTATION_ALLOW_PAYMENT_FINALIZATION`), confirming `'BDT'` currency and matching amount before promoting `pending_orders`.
3. **Browser-Interruption Resilience & Pending Recovery (`[IMPLEMENTED]`):** If a paying customer's browser closes or drops after PayStation payment, both user-facing `PaymentRecoveryBanner` + `check-recovery-status` AND autonomous IPN / 48-hour `pg_cron` (`reconcile-pending-orders`) MUST safely recover and promote the paid registration/donation without forcing a second payment.
4. **Accurate Status & Dual-Approval Gating (`[IMPLEMENTED]`):** Pending online orders (`pending_orders`) and unapproved venue entries (`manual_registrations`) MUST never pass QR scanners (`Gate`, `Food`, `Dress`) or inflate paid attendance counts until payment AND required approvals (`registration_approval_status = 'approved'` & `financial_approval_status = 'approved'`) are completed.
5. **Duplicate Payment & Duplicate Entitlement Prevention (`[IMPLEMENTED]`):** Unique `transaction_id`, `promoted_registration_id` idempotency, `unique_violation` exception guards (`20270607`), atomic student ID locking, and single-claim DB guarantees on meals & T-shirts MUST remain intact across retries and concurrent IPN/return races.
6. **Uniform 2% Gateway Fee & PayStation Zero Double-Charge (`[IMPLEMENTED]`):** Online fees MUST include exact configurable `feeSettings` + uniform `2%` surcharge (`pay_with_charge = '0'` sent to PayStation), while Hand Cash collections carry `৳0` gateway charge.
7. **Frictionless Legitimate Ticket Retrieval & Printable Cards (`[IMPLEMENTED]`):** Verified attendees and donors must retrieve their official Ticket / ID / Thank You cards via `/find-ticket` and printed QR deep links (`/ticket/:id`, `/verify-parent-pass`), preserving `card_serial_number` (`00450–99999`) and alumni `last_class_attended` rendering.
8. **Attendee, Minor & Female Privacy Protection (`[IMPLEMENTED]` + `[DOCUMENTED]`):** Female attendee mobile numbers MUST remain masked in public/ID card surfaces (`mask_mobile_for_id_card`); scanner staff views MUST redact attendee phone/email/transaction PII; unauthenticated bulk scraping of `registrations_2027`, guardian phones, or `qr_token` values MUST be impossible.
9. **Authorized Department-Isolated QR Scanning & Time Windows (`[IMPLEMENTED]`):** Meal, Gate, and Kit scanners MUST authenticate via Supabase Auth, verify `auth.uid()` binding & active status, restrict staff to assigned departments (`BREAKFAST` != `LUNCH` != `DRESS`), and honor Super Admin `Asia/Dhaka` meal schedule controls.
10. **Strict Mathematical Financial & Reconciliation Accuracy (`[IMPLEMENTED]`):** Central Finance equations (`AUTO_SYNC`, `MANUAL_ADJUSTMENT`, `HYBRID`), non-double-counting Personal Advance Reimbursements, `MANUAL_CASH` / `HAND_CASH` (`HCS-*`) vs `PAYSTATION` separation (`20270605`), and balance floor previews MUST remain mathematically invariant across all changes.
11. **Immutable Financial & Audit History (`[IMPLEMENTED]`):** Database immutability triggers (`finance_audit_logs`, `finance_approval_history`, `finance_publication_history`, `financial_ledger`, `souvenir_audit_logs`) and `card_serial_registry` non-recycling (`CANCELLED` on deletion) MUST remain strictly protected.
12. **Portal Separation & Independent Governance Settings (`[IMPLEMENTED]`):** Each of the 5 Admin portals (`PORTAL_ROLE_CONFIGS`), 7 Scanner roles, and 5 Souvenir roles must preserve isolated scopes; `portal_fee_settings` toggles (registration switches, category switches, donation limits, homepage sections, manual stats overrides) must persist authoritatively without silently falling back to browser-only state.
13. **Environment Isolation (`[IMPLEMENTED]`):** Sandbox PayStation transactions must NEVER finalize in production (and vice versa, enforced via `isCrossEnvironmentOrder`); Vercel legacy `/api/*` proxies remain permanently disabled (`410`).
14. **[PROPOSED — REQUIRES OWNER CONFIRMATION]:** Whether anonymous pre-registration `rpc_verify_student_id` may return masked initials / boolean availability + class instead of full institutional `student_name` to eliminate unauthenticated roster harvesting (`SEC-19`), and whether `souvenir_settings.require_captcha_challenge` should be flipped back to `true` (`SEC-10`/`SEC-27`).

---

## 15. CHANGE IMPACT AND SAFE REMEDIATION PLAN

### 15.1 Recommended Phased Implementation Order

```
Phase 0 (Day 1–2 — Emergency DB & Auth Leak Containment, Zero UI Disruption)
  ├─ C1: Lock down v_finance_authoritative_reg_collections (SEC-18)
  ├─ C2: Revoke anon/auth on rpc_verify_and_approve_service + SET search_path (SEC-08, SEC-02)
  ├─ C3: Verify & deploy Edge secrets -> Revoke rpc_lookup_ticket anon/auth & fix SEC-17
  ├─ C4: Revoke anon on rpc_verify_student_qr + drop committee residual policy (SEC-19 part 1, SEC-16)
  └─ C5: Purge git-tracked seed_test_admin.sql, verify live accounts, rotate secrets (SEC-21)

Phase 1 (Week 1 — Payment Recovery Security, Audit Integrity, Staff Sessions & API Lockdown)
  ├─ C6: HMAC recovery token on verify-payment + Lock transaction-status-v1/v2 + Donation trx guard + limit(20) fix (SEC-09, SEC-28, SEC-31)
  ├─ C7: Move audit table INSERTs into actor-locked RPCs + Drop permissive INSERT RLS (SEC-25)
  ├─ C8: Remove localStorage staff session persistence + Fix effectiveAdmin dead fallback (SEC-22, SEC-12)
  ├─ C9: Move current_student_ids reservation inside initiate-payment + Rate limit student/donation lookups (SEC-26, SEC-19 part 2, SEC-20)
  └─ C10: Tighten finance-documents CORS + Fix souvenir-api CAPTCHA/IP/IDOR/serviceKey + Eliminate .or() injection (SEC-13, SEC-10, SEC-24, SEC-27, SEC-01)

Phase 2 (Weeks 2–3 — Sanitization, Storage Privacy, CSP, Passwords & Legacy Vendor Upgrade)
  ├─ C11: Private student-photos / payment-receipts + Signed upload/read URLs + Server magic bytes (SEC-14, SEC-31)
  ├─ C12: Unified DOM sanitization in souvenir-api & RichEditor + Staff SVG escapeXml + FinancialService CSV escape (SEC-06, SEC-05, SEC-07)
  ├─ C13: Enforce strict CSP script-src (drop 'unsafe-inline') + Unify headers + Upgrade jQuery/turn.js (SEC-04, SEC-15, SEC-30)
  └─ C14: Password >= 12 char + MFA + SQL active-status checks + CSPRNG IDs + Sync remaining governance edge bugs (SEC-11, SEC-23, SEC-29, BUG-FUNC-*)
```

---

### 15.2 Detailed Change Specifications (All 11 Compatibility Fields Per Change)

#### Change C1 — Convert `v_finance_authoritative_reg_collections` to `security_invoker = true` (`SEC-18`)
- **Change Objective:** Prevent any low-privilege logged-in account from querying paid registrant PII and transaction references via PostgREST while keeping `super_admin` Central Finance reports intact.
- **Business Justification:** Eliminates Critical RLS bypass exposing all paid participants' names, unmasked phones, and payment references (`registrations_2027`, `guardian_registrations_2027`, `manual_registrations`).
- **Affected Modules:** PostgreSQL view `v_finance_authoritative_reg_collections`; Central Finance RPCs (`fn_finance_compute_metrics`, `rpc_finance_get_revenue_breakdown`, `rpc_finance_get_registration_collection_details`, `rpc_finance_get_official_report_data`, `rpc_get_financial_transparency_summary`).
- **Dependencies:** Confirm all consuming RPCs execute as `SECURITY DEFINER` owned by privileged DB role (`postgres`) and validate `finance_require_super_admin()` (except public summary RPC).
- **Expected Behaviour Before:** Any `authenticated` JWT can `SELECT *` from `/rest/v1/v_finance_authoritative_reg_collections` returning full unmasked PII.
- **Expected Behaviour After:** Direct `SELECT` returns `403` / permission denied for `anon` and `authenticated`; `super_admin` Central Finance dashboards work identically via authorized RPCs.
- **Compatibility Requirements:** Zero frontend modifications required (`CentralFinanceService` never selects the view directly).
- **Regression Risk:** Low — **High ONLY if** any consuming function was accidentally left `SECURITY INVOKER` (verify `pg_proc.prosecdef` before executing).
- **Data Migration Considerations:** Metadata `ALTER VIEW` + `REVOKE/GRANT` only; zero row migration.
- **Rollback Strategy:** Single SQL script re-granting `SELECT` to `authenticated` (not recommended long-term; emergency recovery only).
- **Acceptance Criteria:** Non-`super_admin` authenticated read of view fails; `super_admin` Revenue Breakdown, Official 16-section PDF Report, Drilldown modal, and Public Transparency KPIs return exact pre-change totals.

#### Change C2 — Revoke `rpc_verify_and_approve_service` & Pin `SET search_path` (`SEC-08`, `SEC-02`)
- **Change Objective:** Eliminate legacy client-supplied `p_staff_id` impersonation in QR service approval and pin `search_path` on legacy `SECURITY DEFINER` functions.
- **Business Justification:** Stops low-privilege users (e.g., Souvenir staff) from marking attendee meals/T-shirts/gate entries collected on behalf of any department.
- **Affected Modules:** PostgreSQL functions `rpc_verify_and_approve_service`, `rpc_verify_personal_donation_history`.
- **Dependencies:** Production scanners already route through `verify_student_token_for_department`, `rpc_confirm_gate_event`, `rpc_confirm_food_distribution`, and `dress_distributions`.
- **Expected Behaviour Before:** Any `authenticated` caller passing a `SUPER_ADMIN` `p_staff_id` mutates distributions across all departments.
- **Expected Behaviour After:** Direct PostgREST call to `rpc_verify_and_approve_service` from `anon`/`authenticated` fails with permission error; `search_path` pinned to `public, pg_temp`.
- **Compatibility Requirements:** Confirm zero active callers in production `pg_stat_statements` or mobile wrappers before revoking.
- **Regression Risk:** Very Low (confirmed zero references in current `src/`).
- **Data Migration Considerations:** None.
- **Rollback Strategy:** Restore `verify_student_token_for_department`-style `auth.uid()` check inside `rpc_verify_and_approve_service` instead of keeping it open if any hidden client exists.
- **Acceptance Criteria:** Unauthorized RPC call denied; Gate, Breakfast, Lunch, Dinner, and Dress scanner workflows pass 100% end-to-end.

#### Change C3 — Verify `secure-ticket-lookup` Secrets & Revoke Direct `rpc_lookup_ticket` (`SEC-17`, `SEC-03`)
- **Change Objective:** Eliminate unauthenticated ID-only ticket/guardian/QR token scraping while keeping public ticket retrieval working seamlessly.
- **Business Justification:** Closes Critical leak of minor student photos, unmasked male phone numbers, unpaid registrations, and secret 6-char `qr_token` values.
- **Affected Modules:** `secure-ticket-lookup/index.ts`, `src/services/supabase.ts` (`lookupVerifiedTicket`), `src/components/TicketLookupModal.tsx`, PostgreSQL `rpc_lookup_ticket`, `App.tsx` deep-link resolver.
- **Dependencies:** Live Supabase Edge Function `secure-ticket-lookup` MUST have `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `RATE_LIMIT_HMAC_SECRET` (>= 32 chars) configured and healthy BEFORE revoking DB RPC!
- **Expected Behaviour Before:** Direct PostgREST call `rpc_lookup_ticket('PLSCF-2027-C0001', '')` dumps full attendee & guardian PII + `qr_token` without auth or rate limit.
- **Expected Behaviour After:** Direct `rpc_lookup_ticket` call rejected for `anon`/`authenticated`; `TicketLookupModal` and deep-link fallback route exclusively through `secure-ticket-lookup` requiring ID + 11-digit phone match (or valid scanned QR `id + qr_token` verification), enforcing rate limit and female phone masking, and returning only verified paid/approved tickets.
- **Compatibility Requirements:** Preserve `last_class_attended`, `card_serial_number`, `guardian_qr_token` (only when authenticated/verified via matching phone or valid QR token!), and Donation Thank You lookup in `secure-ticket-lookup` response shape. Confirm UX behavior for users who only enter Mobile Number on `/find-ticket` (must verify whether mobile-only lookup stays enabled via rate-limited Edge endpoint or requires ID + mobile).
- **Regression Risk:** **High** if `secure-ticket-lookup` lacks secrets or fails to match guardian deep links (`verify-parent-pass`).
- **Data Migration Considerations:** None (`ticket_lookup_rate_limits` already exists).
- **Rollback Strategy:** Temporarily deploy hardened `rpc_lookup_ticket` requiring `p_mobile` >= 11 digits, `payment_status = 'paid'`, `registration_approval_status = 'approved'`, masked phones, and excluded `qr_token` on unverified lookup while debugging Edge.
- **Acceptance Criteria:** Anonymous PostgREST call to `rpc_lookup_ticket` fails; `/find-ticket`, `/ticket/:id`, `/verify-parent-pass`, and Donation Thank You lookup work reliably with rate-limit `429` above threshold.

#### Change C4 — Revoke `anon` `rpc_verify_student_qr` & Clean Up Committee Policy (`SEC-19` part 1, `SEC-16`)
- **Change Objective:** Prevent unauthenticated attendee dumps via `rpc_verify_student_qr` (`p_token = NULL`) and remove residual open committee settings policy.
- **Business Justification:** Stops sequential ID scraping of student/alumni PII and cleans residual table grant drift.
- **Affected Modules:** `src/services/supabase.ts` (`verifyStudentTicket`), `CommitteeService`, PostgreSQL `rpc_verify_student_qr`, `organizing_committee_settings`.
- **Dependencies:** `verify-student-id` Edge Function (`JWT` + `staff_accounts`/`admin_accounts` active verify) and `rpc_get_public_committee_directory()`.
- **Expected Behaviour Before:** `anon` can invoke `rpc_verify_student_qr` without token to enumerate names/photos/classes; `organizing_committee_settings` readable directly by `anon`.
- **Expected Behaviour After:** `rpc_verify_student_qr` requires `authenticated` staff/admin role (`current_admin_role() IS NOT NULL OR current_event_staff_role() IS NOT NULL`); homepage committee directory still renders via `rpc_get_public_committee_directory()`.
- **Compatibility Requirements:** Keep anonymous `verifyStudentId` pre-registration flow separate (`Change C9`), and ensure `App.tsx:450` deep-link handler calls `secure-ticket-lookup` (or valid QR verify passing `token` parameter via Edge) rather than `anon` tokenless `verifyStudentTicket`.
- **Regression Risk:** Medium on QR deep link `/verify-parent-pass` if `App.tsx:480` relies on unauthenticated `verifyStudentTicket`. **Verify `App.tsx:470-495` deep link uses `secure-ticket-lookup` when user is unauthenticated!**
- **Data Migration Considerations:** None.
- **Rollback Strategy:** Re-grant carefully scoped helper requiring BOTH `p_identifier` AND matching `p_token` (token non-empty!).
- **Acceptance Criteria:** Tokenless `anon` RPC call denied; Scanner Portal authenticates & scans normally; public `/ticket/:id` & `/verify-parent-pass` QR scans resolve properly.

#### Change C5 — Purge Seed Script & Credential Hygiene (`SEC-21`)
- **Change Objective:** Remove tracked `supabase/seed_test_admin.sql` & untracked `xxxxx.txt`, confirm production auth users lack default demo accounts, and rotate any exposed secrets.
- **Business Justification:** Eliminates risk of well-known demo Super Admin credentials existing in production or VCS history.
- **Affected Modules:** `supabase/seed_test_admin.sql`, workspace root files, live Supabase Auth (`auth.users`, `admin_accounts`, `staff_accounts`).
- **Dependencies:** Owner verification that real organizational `super_admin` login succeeds first (see `GO-LIVE-GUIDE.md` Part 10).
- **Expected Behaviour Before:** Default seed SQL tracked in repository with plaintext test seed literal.
- **Expected Behaviour After:** Template/placeholder seed file without real password literals; live DB confirmed free of demo `@gmail.com` accounts; local notes removed.
- **Compatibility Requirements:** Preserve non-prod developer setup documentation using runtime env/CLI prompts.
- **Regression Risk:** **Critical if locked out before confirming production admin** — NEVER delete live `admin@gmail.com` until real organizational `super_admin` is tested!
- **Data Migration Considerations:** Manual DB verification SQL (`readonly_checks.sql` Query 8).
- **Rollback Strategy:** Backup real admin credentials / Supabase dashboard auth emergency access.
- **Acceptance Criteria:** Git HEAD contains zero admin password literals; real org admins log in cleanly.

#### Change C6 — Stateless HMAC Recovery Token & Split PayStation Auth Guards (`SEC-09`, `SEC-28`, `SEC-31`)
- **Change Objective:** Protect `check-recovery-status`, `record-payment-outcome`, and `transaction-status-v1/v2` while preserving anonymous user payment return & recovery, close donation binding/replay gaps, and remove `.limit(20)` supersession bug.
- **Business Justification:** Prevents unauthenticated PayStation oracle probing, `pending_orders` failure tampering, cross-flow donation `trx_id` replay, and silent failure of duplicate-payment recovery banners once paid rows > 20.
- **Affected Modules:** `verify-payment/index.ts`, `initiationHandler.ts`, `callbackUrl.ts`, `PayStationService`, `PaymentModal.tsx`, `DonationPage.tsx`, `App.tsx`, `rpc_record_donation`.
- **Dependencies:** `PAYMENT_SIGNING_SECRET` (already required by `verify-payment`), `Registrations_2027` phone index.
- **Expected Behaviour Before:** Any HTTP caller without auth can query PayStation or overwrite unpaid `pending_orders.gateway_status`; omitting `invoice_number` skips `pending_orders` donation binding; `.limit(20)` drops older matches.
- **Expected Behaviour After:**
  - `transaction-status-v1/v2` requires Admin Bearer JWT (`401` otherwise).
  - `initiate-payment` computes `recoveryToken = HMAC(PAYMENT_SIGNING_SECRET, invoice_number)` and returns it in JSON + embeds `recovery=...` into signed `callback_url`.
  - `check-recovery-status` and `record-payment-outcome` require valid `Origin` + `recoveryToken` (`403` without).
  - `record-donation` requires valid donation `pending_orders` invoice AND `rpc_record_donation` verifies `trx_id` does not exist in `registrations_2027` / `manual_registrations`.
  - `check-recovery-status` filters supersession directly in SQL by normalized `mobile_number` / `student_id`.
- **Compatibility Requirements:** Support an explicit migration grace window (e.g. legacy in-flight browser tabs up to 24h without `recoveryToken` can still rely on server `pg_cron` `reconcile-pending-orders` or read-only banner fallback, or soft-roll with grace cutoff date). Keep IPN route (`action = 'ipn'`) accepting originless PayStation webhooks without HMAC token since PayStation won't send our token, relying on server `/transaction-status` check!
- **Regression Risk:** Medium during rollout transition for browsers mid-checkout.
- **Data Migration Considerations:** Add index on `registrations_2027(mobile_number)` if absent (`2027051501` / normalized query).
- **Rollback Strategy:** Feature-flag `REQUIRE_RECOVERY_TOKEN` toggle in Edge Function env while debugging frontend parsing.
- **Acceptance Criteria:** Anonymous PayStation registration/donation checkout, return redirect, cancel retry, interrupted reload recovery, and PayStation IPN + cron reconciliation all pass with zero regression; unauthenticated `transaction-status-v1` returns `401`.

#### Change C7 — Actor-Locked Audit Write RPCs (`SEC-25`)
- **Change Objective:** Remove unconstrained `INSERT` RLS policies on `admin_audit_logs` & `admin_audit_history` while keeping legitimate admin/staff audit trail recording working.
- **Business Justification:** Prevents any compromised scanner or non-super-admin account from forging audit entries attributed to `SUPER_ADMIN`.
- **Affected Modules:** `src/services/supabase.ts` (`recordAuditLog`), `src/services/eventStore.ts` (`recordAuditHistory`), `supabase/functions/admin-audit/index.ts`, PostgreSQL policies & new `rpc_append_audit_*` RPCs.
- **Dependencies:** `auth.uid()` mapping in `admin_accounts` and `staff_accounts`.
- **Expected Behaviour Before:** Any authenticated staff account can insert arbitrary rows into `admin_audit_logs` / `admin_audit_history` with forged `admin_id`/`admin_name`.
- **Expected Behaviour After:** Direct table `INSERT` via PostgREST rejected by RLS; client audit calls invoke `SECURITY DEFINER` RPCs (or `admin-audit`) that ignore client-supplied actor strings and stamp true identity directly from `auth.uid()`.
- **Compatibility Requirements:** Must NOT break `loginAdmin` or `ScannerPortal` status toggles when staff log actions!
- **Regression Risk:** Low-to-Medium if `EventStore` or `AdminDashboard` calls table inserts directly without updating call sites first.
- **Data Migration Considerations:** Keep existing historical rows unchanged; append-only triggers preserved.
- **Rollback Strategy:** Temporarily reinstate RLS policy scoped strictly `WITH CHECK (admin_id = current_admin_id() OR admin_id = current_staff_id())`.
- **Acceptance Criteria:** `AuditHistoryTab` displays new staff/admin actions stamped with authentic actor metadata; forged `INSERT` via PostgREST returns RLS error (`42501`).

#### Change C8 — Eliminate `localStorage` Staff Sessions & Dead Admin Fallback (`SEC-22`, `SEC-12`)
- **Change Objective:** Stop writing `plscf_test_staff_session` to `localStorage` in production and remove `effectiveAdmin` fallback object in `AdminDashboard`.
- **Business Justification:** Prevents shared kiosk/tablet session metadata & PII exposure and enforces fail-closed UI state.
- **Affected Modules:** `src/services/eventStore.ts:412-417`, `src/components/AdminDashboard.tsx:422+`, `src/services/paystation.ts`, `src/utils/rules.ts` / `App.tsx`.
- **Dependencies:** Supabase Auth JWT (`plscf_supabase_auth`) already handles session persistence natively.
- **Expected Behaviour Before:** Every `getActiveStaffSession()` writes active `StaffAccount` JSON (role, department, permissions) to `localStorage['plscf_test_staff_session']`; `effectiveAdmin` literal defaults to `'admin@gmail.com'` internally.
- **Expected Behaviour After:** Staff sessions live solely in React state hydrated fresh from `supabase.auth.getUser()` + `staff_accounts` on load; `effectiveAdmin` removed (all child tabs receive non-null `adminSession` guarded inside login boundary); payment drafts scrub PII aggressively on confirm/cancel/timeout.
- **Compatibility Requirements:** Keep registration draft (`plscf_registration_draft`) & minimal recovery session (`invoiceNumber` + `recoveryToken`) working across PayStation browser redirects so user data is never lost on cancel/back!
- **Regression Risk:** Low (make sure TypeScript compiles cleanly with strict null checks after removing `effectiveAdmin`).
- **Data Migration Considerations:** Clear stale `plscf_test_staff_session` on production startup (`store.ts`).
- **Rollback Strategy:** Restore read-only memory cache if profile fetch latency noticed.
- **Acceptance Criteria:** `npm run build` succeeds; reload on `/scanner` keeps staff signed in while `localStorage['plscf_test_staff_session']` stays empty; logged-out `/admin` renders login screen strictly.

#### Change C9 — Move Student ID Locking Into Payment Initiation & Harden Rate-Limited Lookups (`SEC-26`, `SEC-19` part 2, `SEC-20`)
- **Change Objective:** Eliminate 120-min anonymous `current_student_ids` lock DoS, rate-limit Student ID pre-checks, and move 4-digit donation history check to rate-limited 11-digit Edge lookup.
- **Business Justification:** Prevents DoS blocking genuine current students from registering, prevents full institutional roster scraping, and closes 10,000-attempt donor history brute force.
- **Affected Modules:** `RegistrationPage.tsx`, `studentIdStore.ts`, `verify-payment/initiationHandler.ts`, `secure-ticket-lookup/index.ts`, `FinancialTransparencyDashboard.tsx`, `financialService.ts`, SQL `rpc_reserve_student_id`, `rpc_verify_student_id`, `rpc_verify_personal_donation_history`.
- **Dependencies:** Owner sign-off on whether pre-registration Student ID check displays full name vs masked name/initials (`SEC-19`).
- **Expected Behaviour Before:** Any bot can lock every `current_student_ids` row for 120 min, dump all student names unrate-limited, and brute-force 4-digit donor suffixes.
- **Expected Behaviour After:** `rpc_reserve_student_id` callable ONLY by `service_role` inside `executeInitiatePayment` (fixed 15m TTL + also checks `'ALREADY_USED'` resolving `BUG-FUNC-02`); pre-checkout ID verification & personal donation history run via rate-limited Edge endpoints requiring full 11-digit mobile verification for donation history.
- **Compatibility Requirements:** Handle concurrent student race gracefully in UI (`STUDENT_ID_TEMPORARILY_RESERVED` modal message); update donation lookup UI prompt to clearly request full 11-digit mobile number.
- **Regression Risk:** Medium for UX expectations (user entering last 4 digits of phone must enter full 11 digits).
- **Data Migration Considerations:** Fix `'ALREADY_USED'` check in `rpc_reserve_student_id`; pin `search_path` on donation RPC.
- **Rollback Strategy:** Retain masked partial match fallback temporarily if owner prioritizes 4-digit convenience behind strict Edge IP rate limits (`3` tries/hr).
- **Acceptance Criteria:** Current student online checkout reserves ID at initiation and unlocks on cancel/expiry; direct `anon` RPC calls to reserve/donation history fail; rate limits throttle brute-force cleanly.

#### Change C10 — Lock `finance-documents` CORS, Fix `souvenir-api` & Remove PostgREST `.or()` Interpolation (`SEC-13`, `SEC-10`, `SEC-24`, `SEC-27`, `SEC-01`)
- **Change Objective:** Eliminate wildcard Vercel CORS, fix Souvenir CAPTCHA replay / XFF spoofing / `serviceKey` typo / reading-progress IDOR / unverified upload factory, and remove `.or()` injection vectors.
- **Business Justification:** Stops cross-origin Vercel abuse, protects Souvenir editorial login (`service_role` `.or()`), stops reading-progress IDOR, and stops anonymous storage abuse.
- **Affected Modules:** `finance-documents/index.ts`, `souvenir-api/index.ts`, `souvenirService.ts`, `SouvenirSubmitAndTrack.tsx`, `supabase.ts`, `userManagementService.ts`, `studentIdStore.ts`, `staffCardService.ts`, `guestService.ts`, `20270512` RPCs.
- **Dependencies:** Exact `APP_ALLOWED_ORIGINS` list (including Vercel preview URLs if used) + `souvenir_settings.require_captcha_challenge` policy decision.
- **Expected Behaviour Before:** Any `*.vercel.app` passes `finance-documents` CORS; `.or()` accepts injected syntax; reading progress `reg:*` overwritable anonymously; `serviceKey` throws `ReferenceError` fallback.
- **Expected Behaviour After:** Strict origin allowlist; parameter allowlisted equality queries / sanitized filter helpers; reading progress moves to `localStorage` for anonymous visitors and `auth.uid()` DB storage for authenticated staff; CAPTCHA nonces are single-use (`require_captcha_challenge` decision applied) and bound to `create_signed_upload`; typo fixed.
- **Compatibility Requirements:** Auto-refresh CAPTCHA challenge cleanly in `SouvenirSubmitAndTrack` after validation errors so contributors aren't trapped.
- **Regression Risk:** Medium for anonymous Souvenir bookmarking (seamless if `localStorage` migration shim added!).
- **Data Migration Considerations:** Add lightweight nonce/challenge tracking column or table for single-use Souvenir CAPTCHAs + orphan upload cleanup policy.
- **Rollback Strategy:** Each sub-change is independent and revertible cleanly inside its respective Edge Function or service file.
- **Acceptance Criteria:** External `.vercel.app` gets `403` on `finance-documents`; `.or()` injection chars rejected or escaped; `staff_login` works with valid IDs & emails; anonymous flipbook remembers page across reload; DB progress RPC denies `anon`.

#### Change C11 — Harden Storage Buckets (`student-photos`, `payment-receipts`, `souvenir-*`) & Server Magic-Bytes (`SEC-14`, `SEC-31`)
- **Change Objective:** Remove open unauthenticated direct Storage `INSERT` policies and protect student/minor portraits from predictable URL scraping.
- **Business Justification:** Eliminates anonymous storage quota abuse, prevents uploading disguised executables, and protects student portraits.
- **Affected Modules:** `StudentPhotoStorageService`, `RegistrationPage.tsx`, `TicketView.tsx`, `IdCardStore`, `AdminDashboard`, `verify-payment`, `souvenir-api`, `storage.objects` SQL policies.
- **Dependencies:** Ensure SVG-to-Canvas PDF exporter (`IdCardStore`) can fetch signed/proxied photos with proper CORS headers without tainting `<canvas>`.
- **Expected Behaviour Before:** `student-photos` is public (`public = true`) & open `INSERT TO public`; `payment-receipts` & `souvenir-*` allow direct anon upload bypassing CAPTCHA/payment.
- **Expected Behaviour After:** Signed upload URLs issued via verified Edge Functions with randomized UUID keys (`<uuid>.webp`) + server magic-byte validation on upload/commit; direct public bucket `INSERT` dropped; read URLs migrated either to signed URLs or anonymized UUID-only paths (verify `<canvas>` CORS & PDF bulk 2,500-card performance!).
- **Compatibility Requirements:** Bulk 2,500-card PDF export in `IdCardStore` must batch/resolve valid image URLs without hitting per-image rate limits! Keep UUID-only path or batched Edge signed URLs.
- **Regression Risk:** **High** if bucket toggled `public = false` before updating all `photo_url` readers (`TicketView`, `IdCardStore`, `AllBookings`, `RegistrationModal` preview).
- **Data Migration Considerations:** Existing `registrations_2027.photo_url` rows point to public object URLs; migrate reader component URL resolver dynamically (`extractStoragePathFromPublicUrl` already exists in `studentPhotoStorageService.ts`!).
- **Rollback Strategy:** Flip bucket `public` flag or keep backward-compatible signed-URL fallback helper during cutover.
- **Acceptance Criteria:** Anonymous direct Storage POST rejected; legitimate registrant uploads photo, views TicketView, and `super_admin` exports 2,500-card PDF batch with zero missing photos!

#### Change C12 — Unify HTML Sanitization, Staff SVG XML Escaping & Financial CSV Neutralization (`SEC-06`, `SEC-05`, `SEC-07`)
- **Change Objective:** Eliminate stored/export XSS and spreadsheet formula injection vectors across Souvenir, Staff ID SVG export, and FinancialService CSV export.
- **Business Justification:** Protects admins/editors, print operators downloading SVGs, and spreadsheet users exporting transparency financials.
- **Affected Modules:** `souvenir-api/index.ts`, `souvenirMedia.ts`, `SouvenirRichEditor.tsx`, `staffCardTemplate.ts`, `staffCardGenerator.ts`, `financialService.ts`.
- **Dependencies:** Shared `security.ts` (`formatCsvRow`, `escapeXml` / `sanitizeSvg`) and `dompurify`.
- **Expected Behaviour Before:** `staffCardTemplate.ts` interpolates raw XML strings; `financialService.ts` concatenates raw CSV strings; `souvenir-api` strips HTML via regex & undo/redo sets raw `innerHTML`.
- **Expected Behaviour After:** Staff SVG escapes all text fields identically to `guestCardTemplate.ts`; `financialService.ts` uses `formatCsvRow()`; Souvenir uses strict allowlist sanitizer server-side + client undo/redo.
- **Compatibility Requirements:** Preserve valid Bangla Unicode, currency formatting, QR `data:image/svg+xml` / `data:image/png`, and safe editorial typography tags.
- **Regression Risk:** Low.
- **Data Migration Considerations:** Optional one-time read/scrub of legacy `souvenir_submissions.content_html`.
- **Rollback Strategy:** Revert individual utility helper cleanly.
- **Acceptance Criteria:** Browser & unit XSS/CSV/SVG regression suites (`npm test`) pass 100% including new Staff SVG & FinancialService CSV security test cases.

#### Change C13 — Tighten CSP (`script-src`), Align Security Headers & Modernize Vendor Scripts (`SEC-04`, `SEC-15`, `SEC-30`)
- **Change Objective:** Remove `'unsafe-inline'` from `script-src`, unify CSP & `Permissions-Policy` across `vercel.json`/`public/_headers`/`index.html`/`vite.config.ts`, audit `/rest/v1/*` proxy necessity, and upgrade jQuery 3.6.0 + modernize `turn.js`.
- **Business Justification:** Establishes strong CSP XSS defense-in-depth and eliminates unmaintained 2012 static DOM libraries.
- **Affected Modules:** `vercel.json`, `public/_headers`, `index.html`, `vite.config.ts`, `public/assets/souvenir/vendor/`, `src/components/souvenir/initSouvenirBook.ts`.
- **Dependencies:** Owner verification of whether `/rest/v1/*` proxy and audio recording microphone permissions are required in Bangladesh production traffic.
- **Expected Behaviour Before:** `'unsafe-inline'` in `script-src`; divergent CSP/microphone policies; jQuery `3.6.0` & 2012 `turn.js`.
- **Expected Behaviour After:** Single synchronized `script-src 'self'` CSP across all configs cleanly loading Vite bundles; maintained flipbook library (`StPageFlip`/`react-pageflip` or isolated jQuery `3.7.1+`).
- **Compatibility Requirements:** Ensure JSON-LD `<script type="application/ld+json">` remains valid without triggering CSP `script-src` violation (JSON-LD is data, not executed JS, verified across modern browsers) and PayStation `connect-src` / `form-action` / `frame-src` intact across every host.
- **Regression Risk:** Medium — inline event handlers or third-party browser injections or `turn.js` internals can trigger console errors if untested.
- **Data Migration Considerations:** None.
- **Rollback Strategy:** Maintain staging preview verification before flipping production headers.
- **Acceptance Criteria:** Zero CSP violations in DevTools across all public, registration, payment, admin, scanner, and souvenir flipbook routes.

#### Change C14 — Passwords, SQL Active Checks, CSPRNG IDs & Governance Edge Fixes (`SEC-11`, `SEC-23`, `SEC-29`, `BUG-FUNC-*`)
- **Change Objective:** Raise password minimum to 12+ chars & enable executive MFA, verify active/unlocked status inside SQL role helpers + immediate token revocation, replace remaining `Math.random()` generators with `crypto.getRandomValues()`, and close residual governance UI gaps (`PaymentModal.tsx:79` `1500` fallback, `Header.tsx:76` category open check, `DonationPage.tsx:837` international CTA open check, `BUG-FUNC-09` server eligibility checks, `BUG-FUNC-10` deletion sync).
- **Business Justification:** Completes defense-in-depth identity, token unpredictability, and client/server governance parity.
- **Affected Modules:** `ForcePasswordChangeGate.tsx`, `userManagementService.ts`, `20270316` / `20270319` SQL functions, `paystation.ts`, `PaymentModal.tsx`, `DonationPage.tsx`, `Header.tsx`, `guestService.ts`, `staffCardService.ts`, `manualRegistrationService.ts`, `registrationPayload.ts`, `rpc_delete_registration`.
- **Dependencies:** User communication prior to rolling out 12-char password requirement; update unit tests checking 6-char boundary (`userManagement` test).
- **Expected Behaviour Before:** 6-char password min; super-admin self-rotation blocked; `Math.random()` IDs; minor header/fallback governance mismatches.
- **Expected Behaviour After:** Consistent 12-char policy + MFA for `super_admin`/`finance_manager`; immediate deactivation across JWT + SQL; CSPRNG tokens everywhere; zero category/parentFee drift across UI & backend.
- **Compatibility Requirements:** Existing active accounts keep logging in without lockouts until next password change; invoice & ID prefixes preserved identically (`PLSCF27-*`, `INV-DON-*`, `GST-*`, `STF-*`).
- **Regression Risk:** Low-to-Medium (existing tests asserting 6-char password rejection & ID format must be updated intentionally).
- **Data Migration Considerations:** Update SQL role helper functions + `rpc_delete_registration` cleanly.
- **Rollback Strategy:** Reversible per SQL migration / PR without touching historical participant rows.
- **Acceptance Criteria:** Complete `npm test` + E2E staging verification pass across all roles and journeys.

---

## 16. REGRESSION TESTING REQUIREMENTS

### 16.1 Verified Existing Automated Test Baseline
**[IMPLEMENTED — OBSERVED DIRECTLY VIA `npm test` (`tsx --test src/utils/*.test.ts`)]:**
- **Repository Test Inventory:** `63` test files under `src/utils/*.test.ts` executed as `30` registered test suites totaling **`674` passing tests (`0` failures, `0` skipped, `0` cancelled)** in ~9.8s (covering core fee rules, PayStation order-bound currency/callback isolation, token generation/QR privacy, department scanner RBAC, Venue Desk <-> Central Finance invariants, Central Finance formulas/Asia-Dhaka schedules, card serial 2,500-card PDF/ZIP generation, committee CSV/privacy, Souvenir workflow, XSS/CSV/SVG sanitization, and User Access rules).
- **Critical Caveat:** Existing `npm test` runs offline with stubbed/local mocks (Supabase network calls fail cleanly into offline fallback during tests — observed `ENOTFOUND hnthoszbkhvygoowtvau.supabase.co` logs). Therefore, **live Supabase RLS, PostgREST view permissions, Deno Edge Function secrets, and PayStation sandbox redirects MUST be tested against an integrated staging Supabase + Vercel Preview environment**.

### 16.2 Master End-to-End Functional Regression Test Matrix

| Test ID | Feature | User Role | Preconditions | Normal User Action | Expected Result | Expected Database State |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **REG-01** | Public Homepage & Section Governance | Anonymous Visitor | `system_settings` has configured `portal_fee_settings` | Load `/` & toggle EN/BN language | All enabled sections render dynamically; disabled sections stay hidden; governance closed banner hides closed actions | Read-only via `rpc_get_public_governance_settings` & `rpc_get_public_reunion_stats` (zero mutations) |
| **REG-02** | Online Alumni Registration + PayStation | Anonymous Alumnus | `registrationOpen = true`, `alumniRegistrationOpen = true`, `paymentEnabled = true`, PayStation Sandbox enabled | Fill alumni details, upload valid JPEG/PNG <= 200KB, choose T-shirt size, pay on PayStation Sandbox | Subtotal + uniform 2% gateway fee charged (`pay_with_charge=0`); redirects back -> Ticket & ID card displayed cleanly | `pending_orders.status='paid'`; 1 row in `registrations_2027` (`payment_status='paid'`); 5-digit `card_serial_number` allocated in `card_serial_registry`; `financial_ledger` created |
| **REG-03** | Online Current Student + Guardian Pass | Anonymous Current Student | `current_student_ids` has ACTIVE `AVAILABLE` student ID; student is female OR male `< Class 6` | Verify Student ID, fill form, enable Guardian Pass (`parentFee`), complete PayStation checkout | Student ID locked 15m -> promoted; both Student & Guardian (`P-`) cards render with masked female mobile | `registrations_2027` (`has_parent=true`) + linked `guardian_registrations_2027` (`PLSCF-2027-G...`) + 2 distinct `card_serial_number`s; `current_student_ids.verification_status='USED'` |
| **REG-04** | Male Class 6+ Guardian Block | Anonymous Student / Alumnus | Current student Class 6–12 & male OR Alumni & male | Inspect Registration form & submit attempted request | UI disables/hides Guardian option (`isGuardianEligible === false`); no guardian surcharge applied | Zero `guardian_registrations_2027` rows created |
| **REG-05** | Interrupted Payment Browser Drop Recovery | Anonymous Registrant | Payment completed on PayStation, user closes browser tab before callback return | Reopen website on same browser -> click banner Check Status, OR trigger `pg_cron` reconciliation | `PaymentRecoveryBanner` recovers paid order -> displays verified Ticket without charging twice; or server cron promotes within 48h | Single `registrations_2027` row (no duplicate on delayed return + IPN race); `pending_orders.promoted_registration_id` linked |
| **REG-06** | Failed / Cancelled Payment Retry | Anonymous Registrant | User cancels on PayStation checkout page | Click Cancel on PayStation -> returns to site -> clicks retry | Form fields preserved cleanly from `plscf_registration_draft`; previous `current_student_ids` reservation released; retry issues new invoice | Cancelled order marked `gateway_status='cancelled'` (`status='pending'`), excluded from `registrations_2027` |
| **REG-07** | Duplicate Registration & Race Protection | Anonymous / Malicious | Concurrent two tabs pay / IPN + Return arrive simultaneously | Complete checkout in Tab 1 + trigger second IPN/Return | Only 1 registration row created; second attempt for already-registered Student ID blocked | Unique constraint / `unique_violation` handler guarantees 1 row per `transaction_id` & `student_id` |
| **REG-08** | Standalone Donation + Hall of Fame | Anonymous Donor | `donationOpen = true`, `minDonation >= 200` | Enter `>= 200` BDT donation, choose PayStation -> complete checkout | Exact net donation principal (excl. 2% fee) recorded; donor appears on Hall of Fame; Thank You Card printable | Row in `donations` + synced row in `donations_2027` + `pending_orders.status='paid'` |
| **REG-09** | Personal Donation History Verification | Anonymous Donor | Donor has `>= 1` paid donation linked to Registration/Mobile | Search donation history with Registration ID + full matching mobile | Displays verified personal donation history & total cleanly; rejects invalid/unmatched mobile; throttles brute force | Read-only check; zero unverified PII leaks on mismatch |
| **REG-10** | Public Ticket Lookup & QR Deep Links | Anonymous Participant | Paid registration & linked guardian pass exist | Search `/find-ticket` with ID + mobile; also open `/ticket/:id?token=...` & `/verify-parent-pass` URL | Shows verified pass, masks female phone (`*******1234`), displays `lastClassAttended` for alumni & `card_serial_number`, hides unpaid/pending tickets cleanly | `ticket_lookup_rate_limits` counter updated; direct unauth `rpc_lookup_ticket` blocked post-remediation |
| **REG-11** | Venue Desk Cash Enrollment -> Dual Approval | `registration_officer` -> `finance_manager` | Authenticated Venue Officer & Finance Manager accounts | Officer creates Cash manual registration (`>= 1` BDT); Finance Manager approves Financial & Registration | Ticket unavailable for QR scan until both approvals done; once approved, Cash appears automatically in Central Finance `Available Cash` (`HCS-*`) & `All Bookings` | `manual_registrations` approved; promoted to `registrations_2027` (`gateway_provider='MANUAL_CASH'`); `finance_hand_cash_collections` (`HCS-*`) & `finance_cash_transactions` inserted |
| **REG-12** | Venue Desk Bank / bKash & Refund Protection | `admin` -> `super_admin` | Approved manual Bank registration exists | Finance verifies bank receipt (`rpc_manual_verify_bank_receipt`); Super Admin reconciles | Appears cleanly in Revenue Breakdown under `MANUAL_BANK` without creating phantom PayStation settlement deficit | `manual_registrations.bank_receipt_verified = true`, `gateway_provider = 'MANUAL_BANK'` |
| **REG-13** | Department-Isolated Event QR Scanners | `BREAKFAST_STAFF`, `GATE_STAFF`, `DRESS_STAFF` | Authenticated staff active in `staff_accounts`; Breakfast scanner window ACTIVE in `MealControlService` | Breakfast staff scans valid attendee QR -> confirms Breakfast; attempts Lunch scan or Dress confirm | Breakfast marked collected cleanly (`alreadyCollected` on second scan); Lunch/Dress rejected with RBAC isolation; phone/email redacted from scanner screen | `food_distributions` row created; audit history logged under real authenticated `staff_accounts.id` |
| **REG-14** | Guest & Staff Non-Registrant Pass Lifecycle | `admin` (Guest), `super_admin` (Staff), `GATE_STAFF` | Batch generated cleanly (`GST-*`, `STF-*`) | Export SVG/PDF cards; Gate staff activates Guest Card; Food staff serves Guest meal; Admin revokes lost card | Staff SVG safely escapes XML chars; activated Guest claims meal once; revoked card fails scan immediately | `guest_cards`, `guest_gate_activations`, `guest_food_collections`, `card_serial_registry` updated atomically |
| **REG-15** | Bulk ID Card PDF & ZIP Export | `super_admin` / `registration_officer` | Mixed Current, Alumni & Guardian paid cards w/ serials & photos | Open `idCardManagement`, select multi-batch cards, export A4 9-up PDF + Category ZIP | All cards validated & sorted strictly by 5-digit `card_serial_number`; front+back & QR URLs accurate | `id_card_download_jobs` & `id_card_download_logs` inserted |
| **REG-16** | Central Finance Expense, Proof Vault & Public Sync | `super_admin` | Category & Cash/Bank balances exist | Create Cash expense, upload receipt PDF/JPG, transition `DRAFT -> SUBMITTED -> VERIFIED -> APPROVED`, toggle `public_visibility`, download 16-section PDF | Preview blocks negative balances; Cash balance decreases; approved public expense & receipt preview appear on Homepage within Dhaka schedule | `finance_expenses`, `finance_expense_documents`, `finance_cash_transactions`, `finance_approval_history` & immutable `finance_audit_logs` |
| **REG-17** | Central Finance Access Isolation | `finance_manager` / `admin` / `souvenir_staff` | Authenticated non-`super_admin` user | Attempt to open `centralFinance` UI or query `/rest/v1/v_finance_authoritative_reg_collections` or `rpc_finance_*` | Tab hidden / AccessDeniedGate triggered; direct view `SELECT` and RPC calls return `403` permission denied | Zero rows returned; zero mutations |
| **REG-18** | Digital Souvenir Submission, Moderation & Book | Anonymous Contributor -> `teacher_editor` -> `super_admin` | Active Souvenir edition exists | Contributor completes challenge, uploads compressed photo, submits memory; Editor approves; Super Admin assigns to page & publishes; Reader flips book | XSS payloads neutralized; tracking token edits work; Flipbook renders published Bangla prose smooth on desktop & mobile | `souvenir_submissions`, `souvenir_revisions`, `souvenir_notifications`, `souvenir_publication_versions` updated cleanly |
| **REG-19** | Portal Role Isolation, Password Change & Cross-Tab Logout | `super_admin`, `finance_manager` | Accounts active; 1 account has `must_change_password = true` | Log in to wrong portal -> verify rejection; log in with temp pw -> ForcePasswordChangeGate; click Logout in Tab 1 | Wrong portal shows `AccessDeniedGate`; temp pw enforces min length; Logout clears session across Tab 1 & Tab 2 without writing `plscf_test_staff_session` | `auth.users` password updated & `must_change_password = false`; `admin_audit_logs` records real actor |
| **REG-20** | Governance Toggle Persistence & Propagation | `super_admin` -> Anonymous Public | Logged in as `super_admin` | Disable `alumniRegistrationOpen` or update `parentFee` in `feeSettings`; open fresh incognito browser on `/register` | Settings persist to `system_settings`; incognito browser reflects new closed state & fee immediately; `verify-payment` enforces matching DB amount | `system_settings.value` (`portal_fee_settings`) updated; realtime & broadcast channels notified |
