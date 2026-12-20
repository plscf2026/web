# PLSC Reunion 65 — Souvenir Book Module: Complete Technical & Functional Specification Report

> **Audit Scope & Methodology**: Read-only forensic inspection of all frontend components, utilities, stylesheets, static vendor/media assets, Supabase database migrations (`20270508000000` through `20270512000000`), Edge Function (`supabase/functions/souvenir-api/index.ts`), build/deployment configurations, unit tests, and Playwright E2E tests within `/Users/sagarkumarsaha/Desktop/1 plsc2027/plscf65`. Zero application source files or database schemas were modified during this audit.

---

## 1. Module Overview

### 1.1 Purpose & Objectives
The **Souvenir Book Module** ("স্মরণিকা গ্রন্থ" / "The Grand Souvenir Book") is an isolated digital heritage commemorative magazine, contributor intake pipeline, two-stage editorial review system, page-composition studio, and print/export subsystem built for the **Police Lines School & College, Faridpur (PLSC) 65 Years Grand Reunion (1962–2027)**.

Its core objectives are:
1. **Public Commemorative Reading**: Present an authentic, tactile 3D-textured Turn.js flipbook experience (`desktop` double-page spread vs `mobile/portrait-tablet` adaptive single-page immersive reader) with audio page-flip SFX, chapter organization, Bangla/English UI switching, deep-linking (`?read=SUV-2027-XXXXXX`), search/index filtering, embedded submission photos, and playable voice memories.
2. **Public Memory Collection & Self-Service Tracking**: Allow alumni, current students, current/former teachers, guardians, and well-wishers to compose rich-text stories, attach photos (auto-compressed to WebP + thumbnails) and voice recordings (WAV/WebM/MP4), pass an optional registered-mobile eligibility gate and math CAPTCHA, recover unsent drafts via IndexedDB, receive a `Tracking ID` + one-time `Edit Token`, and edit or resubmit when corrections are requested.
3. **Strict Two-Stage Editorial Governance**:
   - **Stage 1 — Souvenir Staff Portal (`/souvenir/staff-login`, `/souvenir/staff`)**: Isolated Teacher & Student Reviewers/Editors can review, copy-edit, add notes, request corrections, reject, or approve submissions—moving approved items **exclusively** into `waiting_for_publication` (never directly published).
   - **Stage 2 — Super Admin Management Portal (`AdminDashboard` → `souvenirManagement`)**: Strictly gated to `super_admin` (`souvenir_is_super_admin()`), controlling final publication, page assignment, Heritage Editorial Studio composition (chapters, 25 templates, Smart Auto Layout, cover designer), staff RBAC provisioning, media/reader/feature-flag configuration, bulk operations, CSV/Excel/Print-PDF exports, storage cleanup, and Recycle Bin permanent deletion.

### 1.2 Existing Features & Functionalities Summary
- Interactive Turn.js flipbook reader (`initSouvenirBook.ts`) with 7-layer physical cover, dynamic responsive folio layout, lazy DOM window hydration for 5,000+ entries, swipe/pinch-zoom/pan gestures, audio playback, Continue Reading bookmarking, Index Filter modal, and Share/Deep-Link copy.
- React-based Submit & Track suite (`SouvenirSubmitAndTrack.tsx`, `SouvenirRichEditor.tsx`, `souvenirDraftStore.ts`) supporting optional registered-mobile verification & autofill, IndexedDB scoped local drafts, WebP client image compression, MediaRecorder microphone capture, SHA-256 math CAPTCHA, idempotent retries (`client_submission_id`), upload progress overlay, and Tracking ID + Edit Token revision workflow.
- Isolated Souvenir Staff authentication (`souvenir-api` Edge Function `staff_login` + Supabase Auth) and permission-matrix editorial workspace (`SouvenirStaffPortal.tsx`) with forced first-login password rotation, optimistic concurrency (`version_stamp`), notifications, and immutable activity logging.
- Super Admin Souvenir Suite (`SouvenirManagementPortal.tsx`, `SouvenirLayoutManager.tsx`, `SouvenirStaffManagementPanel.tsx`, `SouvenirSubmissionModal.tsx`, `souvenirExport.ts`) with 17 sections, waiting queue, live realtime updates across 5 tables, editorial studio with auto/manual/hybrid pagination & story splitting, layered cover customizer with draft/publish history, and jsPDF print book export with QR codes for voice notes.

### 1.3 Overall Architecture
The module operates as a **hybrid React 19 + Legacy Vanilla DOM/jQuery Turn.js island + Supabase PostgreSQL/Storage/Realtime/Edge Function stack**:

```
┌───────────────────────────────────────────────────────────────────────────┐
│ Routing & Entry Shell (src/App.tsx, src/utils/navigation.ts)              │
│   /souvenir, /souvenir-book, /souvenir/staff-login, /souvenir/staff       │
│   HomePage (partial/buggy link), Footer, AdminDashboard (super_admin)     │
└───────────────────┬───────────────────────────────┬───────────────────────┘
                    │                               │
     ┌──────────────▼──────────────┐     ┌──────────▼──────────────────────┐
     │ Public & Staff React Shell  │     │ Super Admin Portal (Lazy Tab)   │
     │ src/components/SouvenirPage │     │ SouvenirManagementPortal.tsx    │
     │  ├─ Public Reader Island    │     │  ├─ Dashboard / Submissions     │
     │  │   initSouvenirBook.ts    │     │  ├─ Waiting Queue / Recycle Bin │
     │  │   + vendor/jquery & turn │     │  ├─ SouvenirLayoutManager.tsx   │
     │  ├─ SouvenirSubmitAndTrack  │     │  ├─ SouvenirStaffManagementPanel│
     │  │   + SouvenirRichEditor   │     │  └─ Exports (CSV/XLS/jsPDF+QR)  │
     │  │   + IndexedDB DraftStore │     └──────────┬──────────────────────┘
     │  ├─ SouvenirStaffLogin      │                │
     │  └─ SouvenirStaffPortal     │                │
     └──────────────┬──────────────┘                │
                    └───────────────┬───────────────┘
                                    ▼
┌───────────────────────────────────────────────────────────────────────────┐
│ Unified Service Layer (src/services/souvenirService.ts)                   │
│   • Direct Supabase RPC calls (public, contributor, staff, super_admin)   │
│   • Direct RLS-scoped SELECT/INSERT/UPDATE on 15+ souvenir_* tables       │
│   • Direct Supabase Storage uploads/signed URLs across 6 buckets          │
│   • Supabase Realtime (postgres_changes on 5 souvenir tables)             │
│   • Edge Function invoke('souvenir-api') for staff auth & admin staff CRUD│
└───────────────────┬───────────────────────────────┬───────────────────────┘
                    ▼                               ▼
┌────────────────────────────────────┐ ┌────────────────────────────────────┐
│ Edge Function: souvenir-api        │ │ PostgreSQL + Storage (Supabase)    │
│ • staff_login / change_own_password│ │ • 21 souvenir_* tables + RLS       │
│ • admin_*_staff* lifecycle RPC/Auth│ │ • 35+ SECURITY DEFINER RPCs        │
│ • (Legacy duplicate public actions)│ │ • 6 Storage buckets + helpers      │
└────────────────────────────────────┘ └────────────────────────────────────┘
```

> **Architectural Key Finding**: `SouvenirService` (`src/services/souvenirService.ts`) calls Postgres RPCs and Supabase Storage **directly** from the browser for all public/contributor actions (`getPublicConfig`, `refreshCaptcha`, `lookupEligibleRegistration`, `uploadMediaAsset`, `submitContribution`, `trackStatus`, `verifyEditAccess`, `updateSubmissionByContributor`, `getPublicCatalog`, `getPublicToc`) rather than routing them through `supabase/functions/souvenir-api/index.ts`. Consequently, the public endpoints inside `souvenir-api/index.ts` act as a **redundant/legacy alternate surface**, whereas `staff_login`, `staff_change_own_password`, and `admin_*` staff Auth user provisioning strictly require `souvenir-api`.

### 1.4 User Roles & Responsibilities
| Role | Authentication Mechanism | Access Scope | Publication Authority |
| :--- | :--- | :--- | :--- |
| **Public Visitor / Reader** | Anonymous (`anon`) | Read published flipbook, search TOC/Index, play voice memories, share deep links, persist Continue Reading progress (`reg:`/`staff:` scoped in cloud or `localStorage`/URL) | None |
| **Contributor (Alumni / Student / Teacher / Guardian / Other)** | Anonymous + optional Registered Mobile verification + SHA-256 Math CAPTCHA + one-time `editToken` | Submit new contribution with media, save IndexedDB draft, check status by `Tracking ID`, edit own non-published/correction-requested submission via `Tracking ID` + `Edit Token` | None (`pending` → requires staff/admin review) |
| **Souvenir Staff (`teacher_reviewer`, `teacher_editor`, `student_reviewer`, `student_editor`, `read_only_viewer`, `custom_editorial_staff`)** | Separate `souvenir_staff` profile linked to Supabase Auth (`auth_user_id`), signed in via `souvenir-api` (`staff_login`) | Assigned or all non-deleted submissions per 12 granular permissions; edit text/title/category/attachments; mark `under_review`, `approved` (-> `waiting_for_publication`), `rejected`, `correction_requested`, add notes, view own activity & notifications | **Strictly Prohibited** (Stage 1 only; zero publish, delete, layout studio, settings, or contributor PII phone/email access) |
| **Non-Super Admin Portal Staff (`admin`, `moderator`, `finance_manager`, `registration_officer`)** | Main `admin_accounts` / `staff_accounts` | **Zero access** (`PORTAL_ROLE_CONFIGS` excludes `souvenirManagement`; DB `souvenir_is_super_admin()` returns `false`) | None |
| **Super Admin** | `admin_accounts` with `role = 'super_admin'` verified via `souvenir_is_super_admin()` | Full control: Stage 2 publish/unpublish/reject/archive/restore/permanent delete, layout studio, chapters, cover designer, staff provisioning & permission matrix, feature/access/media/reader settings, categories, exports, storage purge | **Exclusive Final Publisher** |

### 1.5 Module Entry Points & Navigation
| Entry Point | Source File & Lines | Mechanism & Behavior | Status |
| :--- | :--- | :--- | :--- |
| Direct URL `/souvenir` & `/souvenir-book` | `src/utils/navigation.ts` (L68–70, L236–241), `src/App.tsx` (L66–68, L132–146, L717–719) | `resolveRouteFromLocation()` maps `/souvenir` and `/souvenir-book` alias to `{ view: 'souvenir' }`; `App.tsx` forces initial language `'bn'` when entering Souvenir and renders lazy `SouvenirPage`. | **Implemented** |
| Deep Link Query `?read=<trackingId>` | `src/components/SouvenirPage.tsx` (L77–81, L204–215), `src/components/souvenir/initSouvenirBook.ts` (L1334–1342, L2946–2954) | Sets `activeSection` to `'read'`, parses `?read=` param, and calls `openEntryPageInBook(match)` + `openEntryModal(match)` once catalog loads. | **Implemented** |
| Direct URL `/souvenir/staff-login` | `src/utils/navigation.ts` (L236–238), `src/components/SouvenirPage.tsx` (L56–62, L429–443) | Renders `SouvenirStaffLogin` with navigation helper to `/souvenir/staff`. | **Implemented** |
| Direct URL `/souvenir/staff` | `src/utils/navigation.ts` (L239–241), `src/components/SouvenirPage.tsx` (L56–62, L445–457) | Renders `SouvenirStaffPortal` for authenticated active Souvenir Staff. | **Implemented** |
| Top Souvenir Portal Sub-Nav | `src/components/SouvenirPage.tsx` (L468–559) | Sticky navy/gold bar: Home (`onNavigateHome`), Submit (`edit-tab`), Read (`read-tab`), Track (`track-tab`), Editorial Staff Login (`/souvenir/staff-login`), `BN`/`EN` language switch. | **Implemented** |
| Homepage Heritage Pillar Ribbon | `src/components/HomePage.tsx` (L709–714) | Clicking "Read Souvenir / স্মরণিকা পড়ুন" button calls `onNavigate('souvenir')`. | **Implemented** |
| Footer Navigation | `src/components/Footer.tsx` (L228–233) | Footer link button calls `onNavigate('souvenir')`. | **Implemented** |
| Homepage Post-Event CTA Button | `src/components/HomePage.tsx` (L806–812) | Button label says `{t.btnReadSouvenir}` ("Explore Souvenir & Memories" / "স্মরণিকা ও স্মৃতিকথা পড়ুন") **but calls `onNavigate('notices')`!** | **BUG (Wrong Route)** |
| Main Header & Mobile Bottom Nav | `src/components/Header.tsx` (L1–160), `src/components/MobileBottomNav.tsx` (L1–120) | Neither navigation bar includes any link to `'souvenir'`. | **Missing / Omitted** |
| Super Admin Dashboard Tab | `src/components/AdminDashboard.tsx` (L157, L403, L2028–2031, L5942–5946), `src/types/index.ts` (L523) | Renders `<SouvenirManagementPortal>` when `activeTab === 'souvenirManagement' && isSuperAdminAccount`. | **Implemented** |

---

## 2. Complete Feature Inventory

### 2.1 Public Flipbook Reader (`SouvenirPage.tsx` + `initSouvenirBook.ts` + `souvenirReaderViewport.ts`)

| Feature | Purpose & How It Works | Access | Inputs | Processing / Dependencies | Outputs & Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Layered Heritage Cover Stage** | Renders 7-layer physical hardcover book mockup (`cover-heritage-stage`) with `navy-leather-spine` (5 gold bands), configurable desktop/mobile WebP cover artwork (`--cover-desktop-art`, `--cover-mobile-art`), brass clasp (`cover-brass-clasp`), official school crest (`school_logo.png`), live entry counter badge, and primary CTAs (`Open the book` / `Contribute Memory`). | All Visitors | `bookConfig` from `rpc_souvenir_get_public_config()`, catalog count | `SouvenirPage.tsx` L587–711, CSS `@media` rules in `souvenirBook.css` | Rendered cover stage. **Implemented** |
| **Turn.js Responsive Flipbook Engine** | Dynamically loads `/assets/souvenir/vendor/jquery.min.js` & `turn.js`, computes layout via `computeReaderLayoutDimensions()` (`doublePage = true` when `desktop_double_page_mode` and `(vw >= 1024 && vw > vh * 1.05)`, single-page on mobile & portrait tablets), builds spread/cover/TOC/chapter/article/back-cover folios (`MIN_FOLIOS = 10`). | Visitors (`public_reading_enabled`) | Published catalog (`items`, `pages`, `chapters`, `pageAssignments`), `readerSettings`, `categories` | `initSouvenirBook.ts`, `souvenirReaderViewport.ts`, Turn.js 4 | Interactive page-turning book (`double` or `single` display). **Implemented** |
| **Immersive Fullscreen Reader Overlay** | When `readerSettings.immersive_mobile_reader` is `true`, opening the book sets `html[data-souvenir-reader-immersive="true"]`, saves `scrollY`, marks `#root > *:not([data-souvenir-immersive-host="true"])` as `inert`, pushes history state (`#souvenir-reader`), mounts fixed-viewport overlay (`z-index: 2147483000`) with top-right 44px `X` button, ESC & browser Back listeners. | Visitors | Open trigger + `immersive_mobile_reader` flag | `enterImmersiveReader()` / `exitImmersiveReader()` (`initSouvenirBook.ts` L1569–1718) | Zero-scroll distraction-free reader; restores scrollY on close. **Implemented** |
| **Windowed Lazy Folio Hydration & Memory Management** | For large books (`pages.length > 36`), renders lightweight `.folio-shell-placeholder` placeholders and hydrates only visible folios (`radius = 3` around current view -> max ~7–8 folios) while unloading folios > 12 away (`pages.length > 40`). | Visitors | `pages`, Turn.js `turning`/`turned` events | `computeVisibleHydrationWindow()` (`souvenirReaderViewport.ts` L105–128), `syncWindowedHydration()` (`initSouvenirBook.ts` L2700–2795) | Constant bounded DOM footprint at 5,000+ items. **Implemented** |
| **Demo Mode Fallback** | When published catalog has 0 items and `featureFlags.show_sample_demo_when_empty` is `true`, displays 20 seeded entries (`BOOK_DEMO` in `souvenirDemoData.ts`) across 4 chapters with a `sample-notice` banner. | Visitors | Empty catalog + `show_sample_demo_when_empty` | `loadDemoEntries()`, `renderPublicCatalogEntries()` | Bilingual demo flipbook. **Implemented** |
| **Zoom, Pan, Swipe & Keyboard Navigation** | Toggleable toolbar (`reader-controls-toggle`): Zoom In/Out/Reset (`clampZoomScale` 1.0–2.4 in 0.2 steps), double-tap/double-click zoom toggle, 2-finger pinch zoom (`computePinchDistance`), single-finger pan when zoomed > 1.05, horizontal swipe turn when zoom <= 1.05, ArrowLeft/ArrowRight/Escape keys, `jump-to-page` `<select>` (Roman numerals). | Visitors | Touch/pointer/mouse/keyboard events | `initSouvenirBook.ts` L3250–3650 | Responsive gesture navigation. **Implemented** |
| **Continue Reading Bookmarking** | Persists `{ lastFolio, totalFolios, updatedAt }` in `sessionStorage` (`plsc_souvenir_last_folio_v1`) AND cloud `souvenir_reading_progress` table (`rpc_souvenir_save_reading_progress` / `get`) for `reg:*` or `staff:*` scoped visitor keys; shows resume banner (`continue-reading-banner`) when reopening > folio 1. | Visitors (`continue_reading_enabled`) | Folio turns, visitor key from verified registration/staff profile | `saveReadingProgress()`, `maybeShowContinueReadingBanner()` (`initSouvenirBook.ts` L2800–2895) | Cross-session/cloud resume prompt. **Implemented** |
| **Audio Page Flip SFX & Voice Memory Playback** | Plays `/assets/souvenir/audio/cover-open.mp3` & `page-flip.mp3` with synthesized WebAudio filtered noise buffer fallback (`playPaperTurnFallback`); mute/unmute toggle (`sound`). Entries with approved audio render `<audio>` player using signed URLs + blob proxy fallback (`resolvePlayableAudioUrl`). | Visitors | User gesture unlock, mute state, audio URL | `AudioContext`, `HTMLAudioElement`, `resolvePlayableAudioUrl` | Paper SFX + contributor voice playback. **Implemented** |
| **Table of Contents (Index) Filter Modal** | Search input, Role pills (`all`, `alumni`, `former`, `current_student`, `teacher`, `guardian`), Category `<select>`, Period/Batch `<select>`, Sort (`editorial`, `newest`, `az`, `batch`), Voice-only toggle, Reset buttons, Jump to Folio 1, and click-to-open Entry Modal. | Visitors | Click `Index` button or TOC card | `renderIndexFilterDialog()` (`initSouvenirBook.ts` L1810–2010) | **Partial Bug**: Category dropdown uses hardcoded `CATEGORIES` instead of DB `activeCategoryMap`. |
| **Entry Detail Modal & Share / Deep Link** | Opens `<dialog data-sb-id="entry-dialog">` showing full sanitized HTML story, photos carousel/grid, audio player, `"Copy link"` (`?read=<trackingId>` -> `navigator.clipboard.writeText`), and `"View on Book Page"` (`openEntryPageInBook`). | Visitors | Click entry card or `?read=` URL | `openEntryModal()` (`initSouvenirBook.ts` L1290–1420) | Shareable permanent story link. **Implemented** |
| **Live Public Catalog Refresh (Realtime + Interval)** | Subscribes to Supabase Realtime `postgres_changes` (`souvenir_submissions`, `souvenir_page_items`, `souvenir_settings`) + 15-minute `setInterval` (`900_000ms`) in `SouvenirPage.tsx` (L190–285) to re-sync catalog & cover config without reload. | Visitors | Realtime events / timer | `SouvenirService.subscribeRealtime()` | Live public updates. **Implemented** |
| **Legacy Built-in Flipbook Writer Tab (`data-sb-id="writer"`)** | HTML form inside `SouvenirPage.tsx` (L867–1052) + full JS logic in `initSouvenirBook.ts` (L1501–1568, L3033–3150) supporting plain text (400 chars), 5 photos, voice recording, and 12 wax-seal cards. | Unreachable in normal UI | Intercepted by `onRequestSubmitMode: () => setActiveSection('submit')` | `SouvenirPage.tsx` L222–225 | **Dead / Legacy Code**: Hidden & bypassed in favor of `SouvenirSubmitAndTrack`. If reached directly, only saves to volatile in-memory `entries` array. |

### 2.2 Public Contribution, Draft Persistence & Self-Service Tracking (`SouvenirSubmitAndTrack.tsx`, `SouvenirRichEditor.tsx`, `souvenirDraftStore.ts`, `souvenirMedia.ts`)

| Feature | Purpose & How It Works | Access | Inputs | Processing / Dependencies | Outputs & Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Optional Registered Mobile Eligibility Gate & Autofill** | When `featureFlags.require_registered_mobile === true`, displays verification banner requiring a paid/approved PLSC registration mobile. Normalizes Bangla/formatted digits (`normalizeSouvenirBdMobile`), calls `rpc_souvenir_lookup_eligible_registration`, disambiguates multiple family matches on the same mobile, and locks/autofills `fullName`, `sscBatch`, `email`, `contributorType`. | Contributors | 11-digit BD mobile (Bangla/English digits) | `souvenirDraftStore.ts`, DB `registrations_2027` + `guardian_registrations_2027`, rate-limiter `souvenir_lookup_rate_limits` | Verified contributor match & unlocked compose form. **Implemented** |
| **Scoped IndexedDB Auto-Save & Draft Recovery** | Auto-saves contributor text, metadata, compressed photos, recorded audio blobs, and `docItem` in IndexedDB `plscf65_souvenir_local_drafts_v1` (debounced 1500ms), keyed by `public:open` or `reg:<mobile>:<regId>` (`buildSouvenirDraftScopeKey`). Never saves CAPTCHA or edit credentials. Shows restore/discard banner on mount if `hasMeaningfulDraftContent()` is true. | Contributors | Form state & media blobs | `souvenirDraftStore.ts` | Crash/offline-safe local draft restoration. **Implemented** |
| **WYSIWYG Rich Story Editor (`SouvenirRichEditor`)** | `contentEditable` canvas with toolbar (`B`, `I`, `U`, `H2`, `H3`, Align L/C/R, Bullet/Numbered lists, Blockquote, Insert Inline Image), custom 25-step Undo/Redo stacks, DOMPurify sanitization, word/character counters (plain limit 25,000 chars), and Live Preview toggle. | Contributors, Staff, Admin | Formatted text / pasted HTML / inline image files | `SouvenirRichEditor.tsx`, `DOMPurify` (`sanitizeSouvenirHtml`) | Sanitized HTML + plain text. **Implemented** (Inline images stored as base64 data URLs unless `onInlineImageInsert` is wired). |
| **Author Portrait & Supporting Photos (WebP + EXIF Strip)** | Upload 1 author portrait + up to `mediaPolicy.max_images_per_submission` (default 5) supporting photos. Validates MIME + magic bytes (`JPEG`, `PNG`, `WebP`, `HEIC`), redraws onto `<canvas>` (`<= 1920px`, quality `0.82`) stripping EXIF, generates 400px WebP thumbnail + optional archival copy if `keep_print_originals_for_images`. Displays size savings. | Contributors | Image files (`File`) | `validateImageFile()`, `validateAndCompressImage()` (`souvenirMedia.ts`) | Compressed primary + thumbnail WebP blobs. **Implemented** |
| **Voice Memory Recorder & Upload + Downsampling** | Record live voice note up to `mediaPolicy.max_audio_duration_seconds` (default 180s) via `navigator.mediaDevices.getUserMedia` + `MediaRecorder` (`audio/webm` / Safari `audio/mp4`) OR upload `.mp3/.m4a/.aac/.ogg/.wav`. Optionally decodes via `OfflineAudioContext` and encodes 22.05kHz mono 16-bit WAV if smaller. | Contributors | Microphone stream or audio file | `validateAndCompressAudio()`, `encodeMonoWav()` (`souvenirMedia.ts`) | Audio preview + compressed blob. **Warning**: Blocked in Vite dev/preview & Netlify (`microphone=()` in CSP/Permissions-Policy), works on Vercel (`microphone=(self)`). |
| **Document Attachment (PDF / DOCX / DOC)** | State (`docItem`), draft persistence, upload loop (`uploadMediaAsset` to `souvenir-documents`), and delete button (`souvenirSubmitAndTrack.tsx` L2222) exist, and `validateDocumentFile` exists in `souvenirMedia.ts`. | Intended for Contributors | PDF/DOCX/DOC file | `SouvenirSubmitAndTrack.tsx` | **INCOMPLETE / BROKEN**: No `<input type="file">` or UI button exists to attach a document in the submit form! |
| **Dynamic Server-Signed Math CAPTCHA** | Generates `A + B = ?` via `rpc_souvenir_refresh_captcha()` with SHA-256 HMAC token valid 30 min (`1800000ms`), client countdown/stale check, Bangla numeral normalization, lightweight refresh button without losing form text, and backend error differentiation (`CAPTCHA_EXPIRED` vs `CAPTCHA_INCORRECT`). | Contributors (`require_captcha_challenge`) | Numeric answer | `rpc_souvenir_refresh_captcha`, `rpc_souvenir_submit_contribution` | Anti-bot verification. **Implemented** |
| **Idempotent Submission & Live Progress Modal** | Generates persistent `client_submission_id` UUID (`clientSubmissionIdRef`), caches already-uploaded storage paths (`cachedUploadRef`) so network retries skip re-uploading unchanged files, runs 2-pass `rpc_souvenir_submit_contribution` with circular SVG percentage progress overlay (`0%–100%`), deduplicates 24h identical fingerprint (`DUPLICATE_SUBMISSION`), and renders animated Thank You card with `Tracking ID` (`SUV-2027-XXXXXX`) and one-time `Edit Token` (`SUV-EDIT-XXXX-XXXX-XXXX`). | Contributors | All form fields, attachments, consent checkbox, CAPTCHA | `SouvenirService.uploadMediaAsset()`, `submitContribution()` | Submitted record + receipt (`recoveredDuplicate` supported). **Implemented** |
| **Status Tracking & Self-Service Edit / Correction Resubmit** | Mode `'track'`: Enter `Tracking ID` to inspect status (`pending`, `under_review`, `approved`, `rejected`, `correction_requested`, `archived`), publication status, and correction feedback. If `contributor_editing_enabled` and not `published`/`rejected`/`archived`, enter `Edit Token` (`verify_edit_access` -> constant-time check + audit log) to unlock rich editor, remove/add photos, and submit a new revision (`rpc_souvenir_contributor_update`), rotating `editToken` cleanly (`current_revision_number + 1`). | Contributors | Tracking ID + Edit Token | `rpc_souvenir_track_status`, `rpc_souvenir_verify_edit_access`, `rpc_souvenir_contributor_update` | Live status + contributor revision update. **Implemented** |

### 2.3 Editorial Staff Portal (`SouvenirStaffLogin.tsx` + `SouvenirStaffPortal.tsx`)

| Feature | Purpose & How It Works | Access | Inputs | Processing / Dependencies | Outputs & Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Isolated Staff Login & Lockout Protection** | Form accepts Login ID / Email / Auth Email + Password (`SouvenirStaffLogin.tsx`). Calls Edge Function `souvenir-api` (`action: 'staff_login'`), enforces `status === 'active'`, `expires_at`, and 5-attempt / 15-min lockout (`locked_until`), signs into Supabase Auth via `authClient.auth.signInWithPassword`, sets session via `supabase.auth.setSession()`. | Active Souvenir Staff | Login ID + Password | `SouvenirService.staffLogin()`, `souvenir-api` | Authenticated session on `/souvenir/staff`. **Implemented** (Edge Function has bug risks at L1027 & L1043). |
| **Mandatory First-Login Password Rotation** | If `must_change_password === true` (initial onboarding or Super Admin reset), blocks entire workspace behind a full-screen password change form (min 8 chars, confirm match) invoking `souvenir-api` (`staff_change_own_password`). `rpc_souvenir_staff_has_permission()` also rejects all DB actions until `must_change_password = false`. | First-login Staff | New password >= 8 chars | `SouvenirService.staffChangeOwnPassword()` | Unlocks staff workspace. **Implemented** |
| **9-Tab Staff Editorial Workspace** | Tabs: `dashboard` (9 stats + workflow banner), `new_pending`, `all`, `under_review`, `approved` (Waiting for Publication), `correction_requested`, `rejected`, `my_activity` (filterable immutable audit list), `my_profile` (profile, permissions badges, self password change). | Active Staff (`mustChangePassword = false`) | Tab clicks, search, category/status filters | `rpc_souvenir_staff_dashboard_stats`, `list_submissions`, `my_activity` | **UI Bug**: `dashboard` tab renders BOTH stat cards and submission list simultaneously, and `assignedOnly` sticky filter isn't reset across tabs. |
| **Permission-Gated Review & Concurrency-Locked Moderation** | Side-by-side queue + detail pane. Enforces 12 granular DB permissions (`edit_titles`, `edit_categories`, `edit_content`, `replace_attachments`, `approve_submissions`, `reject_submissions`, `request_corrections`, `add_editorial_notes`, etc.), tracks `versionStamp` (`CONFLICT_MODIFIED` error if concurrent edit happened), never exposes contributor `mobile_number`/`email`, logs to `souvenir_staff_activity`, notifies Super Admin, and moves approvals strictly to `waiting_for_publication` (preserving any already-published snapshot via `v_keep_live`). | Active Staff | Submission fields, action button, note/reason | `rpc_souvenir_staff_get_submission`, `rpc_souvenir_staff_review_action` | Stage-1 editorial updates + immutable activity trail. **Implemented** (UX issue: Realtime reloads trigger full-screen `checkingAuth` loader). |
| **Staff Notifications Bell** | Bell badge showing unread count, dropdown list of `SUBMISSION_ASSIGNED`, `CATEGORY_ASSIGNED`, `PERMISSIONS_UPDATED` notifications, click to mark single or all read. | Active Staff | Click bell / notification | `rpc_souvenir_list_notifications`, `mark_notifications_read` | Live notifications. **Implemented** |

### 2.4 Super Admin Souvenir Portal (`SouvenirManagementPortal.tsx`, `SouvenirLayoutManager.tsx`, `SouvenirStaffManagementPanel.tsx`, `SouvenirSubmissionModal.tsx`, `souvenirExport.ts`)

| Feature | Purpose & How It Works | Access | Inputs | Processing / Dependencies | Outputs & Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **17-Section Management Console (Simple & Advanced Modes)** | Top mode switcher toggles between streamlined essential tabs (`Simple Mode`) and all 17 management sections (`Advanced Mode`), plus Guided Tour modal (`tour`), Notifications drawer, and Realtime refresh across 5 tables. | `super_admin` only | Mode/section selection | `SouvenirManagementPortal.tsx` | Full executive dashboard. **Implemented** (Note: stale `section` closure in Realtime effect L213). |
| **Submission Moderation, Inline Preview & Bulk Workflows** | Filter/search/sort (`created_at`, `title`, `display_position`), multi-select checkboxes, bulk actions (`approve_publish`, `approve_draft`, `request_correction`, `reject`, `assign_staff`, `restore`, `soft_delete`), and `SouvenirSubmissionModal` with 4 tabs (`edit` + featured + page assignment, `attachments` + download/replace, `compare` current vs published snapshot + version history, `history` revision timeline + permanent delete). | `super_admin` only | Search/filter, selection, modal edits | `rpc_souvenir_admin_list_submissions`, `moderate_publish`, `bulk_moderate`, `permanent_delete`, `update_submission_content` | Full Stage-2 moderation & Recycle Bin recovery/purge. **Implemented** |
| **Waiting for Publication Queue** | Dedicated queue of staff-approved items (`moderation_status = 'approved'`, `publication_status IN ('waiting_for_publication','draft')`) showing approving staff name & date, target page picker, single/bulk publish. | `super_admin` only | Page selector, checkboxes, publish click | `rpc_souvenir_admin_waiting_queue`, `bulk_publish_waiting` | Stage-2 final publication trigger. **Implemented** |
| **Heritage Editorial Design Studio (`SouvenirLayoutManager.tsx`)** | Hybrid / Auto / Manual composition engine with 5 sub-tabs: `composer` (3-pane Pages Sidebar, Page Canvas with slot reordering & continuation slice badges, Unassigned Pool), `templates` (25 template cards with SVG `SouvenirTemplateThumbnail` previews + 7 Heritage visual themes), `chapters` (CRUD for 10+ Heritage chapters), `cover` (form fields + 4 image uploaders to `souvenir-cover-assets` + Save Draft / Publish / Restore Cover History), `revisions` (Draft Layout Revision restore). Supports Smart Auto Layout (`generateSmartAutoLayoutPlan`), drag-and-drop & up/down arrows, local Undo/Redo stack (`max 30`), Page CRUD/Duplicate/Visibility, and `Publish Approved Edition` versioning. | `super_admin` only | Chapters, pages, templates, item ranks, cover assets | `souvenirEditorialEngine.ts`, `rpc_souvenir_admin_apply_editorial_plan`, `publish_edition`, `restore_version`, `restore_layout_revision` | Structured print/digital edition layout & versioned snapshots. **Implemented** |
| **Souvenir Staff Provisioning & Permission Matrix (`SouvenirStaffManagementPanel.tsx`)** | Search/filter directory of teacher & student staff, create new staff modal (creates Supabase Auth user via `souvenir-api` + displays one-time printable credential receipt), edit profile/expiry/classification, toggle all 12 permissions per user, reset password (forces re-change), toggle active/inactive/suspended status, revoke all Auth sessions (`admin.signOut`), inspect staff activity logs, copy `/souvenir/staff-login` URL. | `super_admin` only | Staff metadata, role preset, 12 permissions, password | `souvenir-api` (`admin_create_staff`, `admin_reset_staff_password`, etc.), `rpc_souvenir_admin_staff_directory`, `update_staff_permissions` | Full isolated staff IAM. **Implemented** |
| **Reports & Print-Ready Book PDF Export (`souvenirExport.ts`)** | Generates 6 artifact types recorded in `souvenir_export_logs`: Full CSV (formula-escaped + BOM), Excel `.xls` (HTML table), Print-Ready A4 Book PDF (`jsPDF` cover + TOC + batch/category grouped articles + QR codes pointing to `?read=<trackingId>` for audio items), Storage Report CSV, Batch Summary CSV, Category Summary CSV. | `super_admin` only | Filtered/all submissions & categories | `souvenirExport.ts`, `jspdf`, `qrcode`, `rpc_souvenir_admin_record_export` | Downloadable reports & PDF. **Bugs**: 200-row pagination cap truncates exports; PDF omits photos & overflows single TOC page. |
| **Settings, Categories, Access Control, Media Policy, Storage Cleanup & Audit Logs** | Manages 4 JSON setting docs (`souvenir_feature_flags`, `souvenir_media_policy`, `souvenir_book_presentation`, `souvenir_reader_settings`), Category CRUD, Storage bucket breakdown + failed attachment status + orphan bucket file scanner/purge, and immutable `souvenir_audit_logs` + `souvenir_staff_activity` inspection. | `super_admin` only | Toggle switches, numeric inputs, category forms | `adminSaveSettings`, `adminSaveCategory`, `adminScanAndCleanOrphanStorage` | Central runtime governance. **Implemented** |

---

## 3. UI/UX and Design Specifications

### 3.1 Styling Architecture & Scoping
- **Flipbook & Submission Shell**: `src/components/souvenir/souvenirBook.css` (2,961 lines) is strictly scoped beneath `.souvenir-book-shell` and `.souvenir-immersive-root` so no global `html`, `body`, or `:root` styles leak into the main PLSC site (verified by unit test #14 and `souvenirReader.spec.ts` #4).
- **Admin & Staff Portals**: Styled via Tailwind CSS v4 utility classes (`AdminDashboard` slate/amber/gold/emerald executive theme; `SouvenirStaffPortal` crisp slate/indigo/emerald cards).

### 3.2 Visual Design System, Colors & Typography (`.souvenir-book-shell`)
- **Primary Palette Tokens (`souvenirBook.css`)**:
  - Navy Leather Cover & Spine: `#091827`, `#071625`, `#0F2742`, `#0D243C`
  - Archival Cream / Heritage Parchment Surfaces: `#F4EBDD` (page ivory), `#EDE1CC` (warm parchment), `#D9C8AA` (aged border/paper edge), `#FAF6EE` (card surface)
  - Heritage Inks: `#30251E` (walnut primary ink), `#493729` (heading sepia ink), `#48423B` (muted charcoal slate)
  - Accents: `#B69A69` / `#C7A652` / `#D6B463` (burnished gold leaf / brass clasp), `#711d29` / `#732824` (crimson heritage wax seal & ribbon maroon)
- **7 Selectable Heritage Visual Themes (`HERITAGE_VISUAL_THEMES`, `souvenirEditorialEngine.ts`)**: `heritage_ivory`, `warm_parchment`, `walnut_classic`, `burnished_gold`, `archival_sepia`, `sage_courtyard`, `midnight_ink`.
- **Typography**: Bengali serif & sans pairings (`Noto Serif Bengali`, `Hind Siliguri`) with English classic editorial pairing (`Cormorant Garamond` / `Playfair Display` + system sans fallback), declared via CSS font stacks inside `souvenirBook.css`. Notice `index.html` allows Fontshare/Google styles where configured, while offline/local runs fall back gracefully.

### 3.3 Layout Structure, Components, Modals & Responsive Breakpoints
1. **Top Portal Strip (`SouvenirPage.tsx` L468–559)**: Sticky 56px navy/gold navigation bar (`position: sticky; top: 0`) containing 4 route tabs (`submit`, `read`, `track`, Staff Portal link) + `BN/EN` toggle. Mobile wraps/scrolls cleanly via flex wrap.
2. **Book Cover Stage (`section[data-sb-id="cover"]`)**: Centered floating book frame with 7 visual layers (`desktop-bg.webp` for `min-width: 768px`, `mobile-bg.webp` for `max-width: 767px`, navy leather spine with 5 raised bands on left edge even on mobile, brass clasp latch on right, school logo & reunion crest). Breakpoints in `souvenirBook.css` optimize spacing at `<= 719px` and `<= 455px`.
3. **Immersive Reader Overlay (`div[data-sb-id="interior"].is-immersive-reader`)**: Fixed full-viewport canvas (`100dvw × 100dvh`, `z-index: 2147483000`). Contains minimal header pill with `Index`, `Sound`, `Zoom/Jump` expandable drawer (`data-sb-id="reader-controls-toggle"`), `BN/EN`, and top-right `44x44px` close `X` (`immersive-close-x`); central stage (`reader-stage`) with Turn.js `[data-sb-id="book"]` and left/right stacked paper-edge illusion divs; bottom compact Prev / Roman Folio / Next bar; optional `continue-reading-banner`.
4. **Native Dialog Modals (Book)**:
   - `dialog[data-sb-id="entry-dialog"]`: Full article reading view, image gallery, HTML5 `<audio>` player, `"Copy link"`, `"View on Book Page"`.
   - `dialog[data-sb-id="sample-index-dialog"]`: Live search bar + clear button, contributor role filter pills, category & batch `<select>`s, sort order `<select>`, voice-only toggle, results counter, empty-state reset.
5. **Submit & Track Cards (`SouvenirSubmitAndTrack.tsx`)**:
   - Single-column focused card (`max-w-3xl`) with verification banner (if registered-mobile mode ON), IndexedDB draft recovery alert, contributor metadata grid, `SouvenirRichEditor` card, photo upload grid (1 author + up to 5 supporting previews with EXIF-stripped size badge), audio recorder timer/waveform-free status bar + preview player, math CAPTCHA box, consent checkbox, sticky submit button, circular SVG upload progress modal, and celebratory confetti Thank You receipt (`souvenirThankYouPop`).
6. **Staff & Admin Modals**:
   - Staff Forced Password Modal (blocking overlay when `mustChangePassword === true`).
   - Admin `SouvenirSubmissionModal` (scrollable split modal with Edit / Attachments / Compare / History tabs).
   - Admin Staff Modals (`Create`, `Edit`, `Permissions Matrix`, `Reset Password`, `Activity Log`) + Guided Tour modal + Notification popover.

### 3.4 UI States (Loading, Empty, Success, Error) & Accessibility
- **Loading States**: Dynamic Suspense fallback in `App.tsx`/`AdminDashboard.tsx`, skeleton/spinner during catalog fetch, Upload circular SVG progress overlay (`0%–100%`), `checkingAuth` banner in Staff Portal.
- **Empty States**: Sample Demo fallback book when catalog is empty (`show_sample_demo_when_empty = true`); friendly no-results empty state in Index modal with `"Reset Filters"` CTA; empty states in Waiting Queue, Recycle Bin, and Staff Activity.
- **Success & Error States**: Inline validation banners, dismissible error alerts distinguishing expired vs incorrect CAPTCHA or optimistic concurrency conflicts (`CONFLICT_MODIFIED`), toast/status banners in Admin & Staff portals, animated Thank You receipt on submit.
- **Accessibility**:
  - `aria-pressed` synchronized on bilingual language buttons (`test #22`), `aria-expanded` on collapsible reader controls, `aria-live="polite"` on status regions, `44x44px` minimum touch target enforced on immersive close `X` button (`souvenirReader.spec.ts` L297–298), background site locked via `inert` attribute while immersive reader is open, ESC key closes reader & native `<dialog>` elements.
  - *Gap*: Several Admin & Staff modal backdrops/icon buttons lack `aria-label` or focus-trap restoration (`SouvenirSubmissionModal.tsx`, `SouvenirManagementPortal.tsx`), and the custom Turn.js interior pages rely on pointer drag/buttons without full screen-reader heading hierarchy inside placeholders.

---

## 4. Complete Action and Event Mapping

Every clickable button, input trigger, gesture, and automated event across all 4 sub-surfaces is cataloged below.

### 4.1 Public Entry, Navigation & Reader Actions (`SouvenirPage.tsx`, `initSouvenirBook.ts`)

| Action / Element | Trigger Event | Eligibility | Frontend Handler & Validations | Backend / DB Operation | Success / Failure Behavior | Source Location |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Top Nav Section Switch (`submit` / `read` / `track`) | `onClick` | Public | `setActiveSection(tab)`; if `read`, closes writer & resets reader state | Catalog load if not yet fetched (`getPublicCatalog`) | Switches React sub-view smoothly | `SouvenirPage.tsx` L483–530 |
| Top Nav `Staff Portal` Button | `onClick` | Public | `navigateToSubRoute('staff-login')` -> `history.pushState` `/souvenir/staff-login` | None | Navigates to `SouvenirStaffLogin` | `SouvenirPage.tsx` L532–540 |
| Language Switcher (`BN` / `EN`) in Top Nav & Book Toolbar | `onClick` | Public | `handleBookLanguageChange(lang)` -> calls `onLanguageChange(lang)` + `bookControllerRef.current.setLanguage(lang)` -> updates `[data-t]` DOM text, `aria-pressed`, `data-book-lang`, re-renders dynamic folios | None (UI state only) | All labels & Turn.js folios switch language immediately | `SouvenirPage.tsx` L331–342; `initSouvenirBook.ts` L3067–3116 |
| Cover `"Open the book"` (`[data-open="reader"]`) / `"Contribute"` (`[data-open="writer"]`) | `onClick` | Public (`public_reading_enabled` for reader) | Reader: calls `openCover('reader')` -> plays cover SFX, enters immersive overlay if enabled, turns to folio 1 (or `?read=` folio) or shows Continue Reading banner. Writer: intercepted by `onRequestSubmitMode()` -> `setActiveSection('submit')` | Progress fetch `rpc_souvenir_get_reading_progress` if visitor key present | Reader opens smoothly; fallback Turn.js alert if script fails | `initSouvenirBook.ts` L2968–3065; `SouvenirPage.tsx` L222–225 |
| Close Immersive Reader (`[data-sb-id="immersive-close-x"]`, `backCover`, `Escape`, Browser Back) | `onClick` / `keydown` / `popstate` | Reader open | `exitImmersiveReader()` -> removes `inert`, restores saved `window.scrollY`, removes `data-souvenir-reader-immersive` lock, pops history state if pushed | None | Returns to exact scroll position on cover | `initSouvenirBook.ts` L1595–1718 |
| Previous / Next Folio (`[data-sb-id="previous"]`, `[data-sb-id="next"]`, Arrow keys, Swipe) | `onClick` / `keydown` / pointer swipe | Reader open | Clamps zoom check (swipe disabled if `zoom > 1.05`), calls `turnEl.turn('previous'|'next')` | Saves folio to `sessionStorage` + debounced `rpc_souvenir_save_reading_progress` | Animates page turn, plays paper audio, updates Roman folio & lazy hydration window | `initSouvenirBook.ts` L2796–2935, L3250–3495 |
| Jump to Page (`[data-sb-id="jump-to-page"]`) | `onChange` | Reader open | Parses integer folio -> `turnEl.turn('page', targetFolio)` | Same progress save | Jumps directly to folio & hydrates window | `initSouvenirBook.ts` L3210–3230 |
| Continue Reading Resume / Dismiss (`continue-reading-resume` / `dismiss`) | `onClick` | Reader with prior folio > 1 | Resume: `turnEl.turn('page', savedFolio)`, hides banner. Dismiss: hides banner | Optional cloud read already done | Jumps to saved bookmark or hides banner | `initSouvenirBook.ts` L2860–2895 |
| Sound Toggle (`[data-sb-id="sound"]`) | `onClick` | Reader open | Toggles `soundMuted` flag, unlocks/mutes `AudioContext` + `HTMLAudioElement` | None | Mutes/unmutes page turn SFX | `initSouvenirBook.ts` L3120–3140 |
| Controls Drawer & Zoom (`reader-controls-toggle`, `zoom-in`, `zoom-out`, `zoom-reset`, pinch, dblclick) | `onClick` / touch / dblclick | Reader open (`zoom_controls`) | `clampZoomScale(scale, 1.0, 2.4)`, applies CSS `transform: translate(...) scale(...)` on `.reader-stage`, shows/hides Reset button | None | Zooms & pans stage cleanly | `initSouvenirBook.ts` L3498–3645 |
| Index Button (`[data-sb-id="index-button"]`) & Filters | `onClick` / `input` / `change` | Reader open | Opens `sample-index-dialog` `<dialog>`; filters `entries` by query/role/category/batch/voice & sorts; clicks reset or row click | None (operates on loaded entries) | Opens Entry Detail Modal for chosen item | `initSouvenirBook.ts` L1810–2015, L3175–3208 |
| Entry Card Click / Modal `"Copy link"` / `"View on Book Page"` | `onClick` | Reader open | `openEntryModal(entry)` displays sanitized HTML + photos + audio; Copy copies `?read=<trackingId>` via Clipboard API; View Page computes folio & calls `openEntryPageInBook(entry)` | Signed URLs already hydrated; audio blob fallback if needed | Copies share URL or turns book to exact article page | `initSouvenirBook.ts` L1290–1420 |
| Catalog Auto-Refresh & Deep Link Listener | Automated (`mount`, `postgres_changes`, `setInterval` 900s) | Any visitor on `/souvenir` | Fetches `getPublicConfig` + paginated `getPublicCatalog` (`pageSize: 200`, max `30` pages), updates `bookControllerRef` seamlessly | `rpc_souvenir_get_public_config`, `rpc_souvenir_public_catalog` | Updates live entries & cover without full reload; logs console warning on failure | `SouvenirPage.tsx` L112–285 |

### 4.2 Contributor Submit & Track Actions (`SouvenirSubmitAndTrack.tsx`, `SouvenirRichEditor.tsx`)

| Action / Element | Trigger Event | Eligibility | Frontend Handler & Validations | Backend / DB Operation | Success / Failure Behavior | Source Location |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `"Verify Mobile & Unlock"` (`lookup`) | `onClick` / Submit | Contributors when `require_registered_mobile = true` | `handleVerifyMobile()`: validates normalized 11-digit BD mobile `^01[3-9]\d{8}$` | `rpc_souvenir_lookup_eligible_registration` (rate-limited: 18/10m client, 15/10m mobile, 120/1m global) | Single match -> auto-fills & locks fields; multi-match -> shows selector cards; 0 matches/error -> inline alert | `SouvenirSubmitAndTrack.tsx` L580–695 |
| Select Multi-Match Registration Card | `onClick` | Contributors with shared family mobile | `handleSelectRegistrationMatch(match)` -> binds `selectedRegistration` & switches IndexedDB scope key | None | Loads registration-specific draft scope & unlocks form | `SouvenirSubmitAndTrack.tsx` L697–745 |
| Restore / Discard Draft Banner | `onClick` | Contributors with saved IDB draft | Restore loads fields + media blobs into state; Discard deletes record from IndexedDB | IndexedDB `plscf65_souvenir_local_drafts_v1` | Restores work seamlessly or clears IDB store | `SouvenirSubmitAndTrack.tsx` L900–970 |
| Form Change Auto-Save | Automated (`useEffect` 1500ms debounce) | Contributors while typing/attaching | Serializes text, metadata, image/audio/doc blobs into IndexedDB excluding CAPTCHA & edit credentials | IndexedDB `put` | Updates `"Draft saved locally at..."` indicator | `SouvenirSubmitAndTrack.tsx` L975–1040 |
| Rich Text Toolbar Buttons (`B`, `I`, `U`, `H2`, `H3`, Align, Lists, Quote, Undo, Redo, Preview, Insert Image) | `onClick` / `onChange` | Contributors / Staff / Admin | Executes `document.execCommand`, pushes snapshot to 25-item undo stack, runs `sanitizeSouvenirHtml`, reads inline image as data URL if `onInlineImageInsert` absent | None | Updates controlled `valueHtml` + `valuePlain` | `SouvenirRichEditor.tsx` L50–195 |
| Author Portrait & Supporting Photos Upload | `onChange` (`<input type="file">`) | Contributors (`public_submissions_enabled`) | `validateImageFile` (magic bytes + max MB) -> `validateAndCompressImage` (WebP + 400px thumb + optional print original) | Held locally until Submit; also saved to IDB draft | Shows WebP preview & compression KB savings | `SouvenirSubmitAndTrack.tsx` L1050–1160 |
| Start / Stop Voice Recording & Audio File Upload | `onClick` / `onChange` | Contributors (requires `microphone=(self)`) | Requests `getUserMedia({ audio: true })`, starts `MediaRecorder`, stops at `max_audio_duration_seconds`, runs `validateAndCompressAudio` | Held locally until Submit | Renders `<audio>` preview + duration badge; shows permission error if blocked by HTTP header | `SouvenirSubmitAndTrack.tsx` L1190–1360 |
| Refresh Math CAPTCHA | `onClick` | Contributors | Calls `onRefreshCaptchaOnly()`, clears input answer & tracks `prevCaptchaTokenRef` | `rpc_souvenir_refresh_captcha()` | Updates question + fresh 30m SHA-256 token | `SouvenirSubmitAndTrack.tsx` L520–565 |
| `"Submit Souvenir Contribution"` | `onSubmit` | Contributors | Checks online state, consent, plain text > 0, valid BD mobile, title, category, non-expired CAPTCHA; generates `clientSubmissionIdRef`; uploads media via `SouvenirService.uploadMediaAsset()` (reusing `cachedUploadRef` on retry) with progress `%` updates; submits RPC | `supabase.storage.from(...).upload()` + `rpc_souvenir_submit_contribution` | Clears IDB draft, renders confetti receipt (`Tracking ID` + one-time `Edit Token`). On CAPTCHA/network failure, preserves inputs & shows error. | `SouvenirSubmitAndTrack.tsx` L1380–1640 |
| Copy `Tracking ID` / `Edit Token` / Open Reader | `onClick` | Submitter on receipt screen | Writes token to clipboard via `navigator.clipboard.writeText` | None | Displays `"Copied"` badge or switches to Reader | `SouvenirSubmitAndTrack.tsx` L1645–1695 |
| `"Check Status"` (`track` mode) | `onSubmit` | Any Tracking ID holder | Trims uppercase tracking ID | `rpc_souvenir_track_status` | Shows status badge, correction message or rejection reason | `SouvenirSubmitAndTrack.tsx` L1700–1745 |
| `"Verify Edit Access"` & `"Save & Resubmit"` | `onSubmit` | Valid `Tracking ID` + `Edit Token` (if editable) | `verifyEditAccess()` -> populates edit form; submit runs image compression/upload -> `contributorUpdateSubmission` (`action: 'contributor_update'`) | `rpc_souvenir_verify_edit_access`, `uploadMediaAsset`, `rpc_souvenir_contributor_update` | Updates revision (`+1`), clears correction flag back to `pending`, rotates/keeps token per RPC | `SouvenirSubmitAndTrack.tsx` L1750–1910 |

### 4.3 Souvenir Editorial Staff Actions (`SouvenirStaffLogin.tsx`, `SouvenirStaffPortal.tsx`)

| Action / Element | Trigger Event | Eligibility | Frontend Handler & Validations | Backend / DB Operation | Success / Failure Behavior | Source Location |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Staff Login Submit | `onSubmit` | Active non-expired Souvenir Staff | Requires non-empty Login ID & Password; invokes Edge Function `staff_login`, sets Supabase Auth session | `souvenir-api` (`staff_login`) -> `souvenir_staff` lookup + Auth `signInWithPassword` + lockout/audit update | Navigates to `/souvenir/staff`; shows lockout/invalid error | `SouvenirStaffLogin.tsx` L25–65; `souvenirService.ts` L1255–1295 |
| Forced / Profile Password Change | `onSubmit` | Authenticated Staff | Validates `newPassword.length >= 8` & match | `souvenir-api` (`staff_change_own_password`) -> `auth.admin.updateUserById` + `must_change_password = false` | Unlocks portal & signs updated session | `SouvenirStaffPortal.tsx` L270–310 |
| Dashboard Cards & Filter Tabs (`9` tabs) | `onClick` | Active Staff (`view_submissions` / `view_assigned_submissions`) | Updates `activeTab`, `search`, `categoryFilter`, `assignedOnly` | `rpc_souvenir_staff_list_submissions` | Renders paginated queue (`pageSize: 25`) | `SouvenirStaffPortal.tsx` L640–790 |
| Open Submission Detail | `onClick` | Active Staff (`canAccessSubmission`) | Calls `SouvenirService.staffGetSubmission(id)`, populates local edit buffers & clears unsaved edit flags | `rpc_souvenir_staff_get_submission` + `createSignedUrl` for attachments | Shows editor, attachments preview, revision history (no contributor phone/email) | `SouvenirStaffPortal.tsx` L240–270 |
| Editorial Actions (`save_edit`, `start_review`, `approve`, `request_correction`, `reject`, `add_note`) | `onClick` | Staff holding matching permission key | Enforces non-empty reason for `reject` & `request_correction`; uploads replacement attachment if selected; passes `expectedVersion` (`versionStamp`) | `rpc_souvenir_staff_review_action` -> optimistic lock check + permission check + revision insert + `waiting_for_publication` on approve + audit log + admin notification | Increments `versionStamp`, reloads workspace; shows conflict banner on `CONFLICT_MODIFIED` | `SouvenirStaffPortal.tsx` L315–415 |
| Bell / Mark Notifications Read | `onClick` | Active Staff | `handleMarkNotificationsRead(id?)` | `rpc_souvenir_mark_notifications_read` | Decrements unread counter | `SouvenirStaffPortal.tsx` L420–445 |

### 4.4 Super Admin Management, Studio, Staff Admin & Export Actions

| Component & Control | Trigger Event | Eligibility | Frontend Validation & Handler | Backend / DB Operation | Success / Failure Behavior | Source Location |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Mode Toggle (`Simple` / `Advanced`) & Section Tabs (`17` sections) | `onClick` | `super_admin` | `setPortalMode` / `setSection` (triggers section data fetch) | Various `admin*` RPCs/queries | Switches active workspace view | `SouvenirManagementPortal.tsx` L610–780 |
| Single / Bulk Moderation (`approve_publish`, `approve_draft`, `request_correction`, `reject`, `unpublish`, `archive`, `soft_delete`, `restore`, `permanent_delete`) | `onClick` | `super_admin` | Confirms destructive actions; requires non-empty reason for `permanent_delete` (only allowed when `is_deleted = true`) | `rpc_souvenir_admin_moderate_publish`, `rpc_souvenir_admin_bulk_moderate`, `rpc_souvenir_admin_permanent_delete` | Moves state, snapshots on publish, logs `souvenir_audit_logs`, triggers realtime sync | `SouvenirSubmissionModal.tsx` L215–315; `SouvenirManagementPortal.tsx` L335–405 |
| Update Submission Content / Feature Star / Replace Attachment / Assign Staff | `onClick` | `super_admin` | Sanitizes HTML via `sanitizeSouvenirHtml`, validates replacement image/audio/doc | `rpc_souvenir_admin_update_submission_content`, `souvenir_submissions` update (`is_featured`), `souvenir_attachments` insert, `rpc_souvenir_admin_assign_staff` | Creates revision + assigns + notifies assigned staff | `SouvenirSubmissionModal.tsx` L150–255; `SouvenirManagementPortal.tsx` L485–520 |
| Waiting Queue Bulk Publish | `onClick` | `super_admin` | Checks >= 1 selected, optional target page ID | `rpc_souvenir_admin_bulk_publish_waiting` | Transitions items from `waiting_for_publication` -> `published` | `SouvenirManagementPortal.tsx` L525–560 |
| Smart Auto Layout (`Generate Auto Draft`) | `onClick` | `super_admin` | Runs `generateSmartAutoLayoutPlan()` across approved items & chapters (avoids consecutive repeat templates, splits stories > 1550 chars) | Saves only in UI studio draft state until user clicks Save Draft | Populates `draftPages` & `draftAssignments` + stats banner | `SouvenirLayoutManager.tsx` L310–365 |
| Studio Page/Item Drag-Drop, Rank Arrows, Undo/Redo, Add/Duplicate/Toggle/Delete Page | Drag / `onClick` | `super_admin` | Pushes snapshot to `undoStack` (max 30); re-computes `displayRank` & `positionRank` | `rpc_souvenir_admin_apply_editorial_plan` (on Save Draft) / `souvenir_pages` mutations | Reorders pages/articles safely in draft mode | `SouvenirLayoutManager.tsx` L370–690 |
| `Publish Approved Edition` & `Restore Edition Version` / `Restore Draft Revision` | `onClick` | `super_admin` | Prompts version label; disables draft flag cleanly | `rpc_souvenir_admin_publish_edition`, `rpc_souvenir_admin_restore_version`, `rpc_souvenir_admin_restore_layout_revision` | Snapshots live edition (`souvenir_publication_versions`), pushes public book live | `SouvenirLayoutManager.tsx` L695–820 |
| Chapters CRUD (`Save` / `Delete` Chapter) | `onSubmit` / `onClick` | `super_admin` | Validates `titleBn`, `titleEn`, unique `slug`, `visualTheme` | Direct RLS insert/update/delete on `souvenir_chapters` | Updates chapter list for composer & reader | `SouvenirLayoutManager.tsx` L825–900 |
| Cover Designer Upload (`desktopArtwork`, `mobileArtwork`, `schoolLogo`, `schoolPhoto`), Save Draft, Publish Cover, Restore Cover History | `onChange` / `onClick` | `super_admin` | `validateImageFile` -> uploads to public `souvenir-cover-assets` bucket; saves JSON to `souvenir_settings` keys | `adminUploadCoverAsset`, `adminSaveCoverDraft`, `adminPublishCover`, `adminRestoreCoverHistory` | Live updates cover on `/souvenir` upon Publish | `SouvenirLayoutManager.tsx` L905–1025 |
| Staff Admin Actions (Create, Update Profile, Permission Matrix, Reset Password, Toggle Status, Revoke Sessions, Activity) | `onSubmit` / `onClick` | `super_admin` | Validates loginId, role, password >= 8, expiry | Edge Function `souvenir-api` (`admin_create_staff`, `admin_reset_staff_password`, `admin_toggle_staff_status`, `admin_revoke_staff_sessions`, `admin_update_staff_profile`) + RPC `update_staff_permissions` | Displays one-time credential card & logs audit event | `SouvenirStaffManagementPanel.tsx` L160–460 |
| Export Reports (`CSV`, `Excel`, `Print PDF`, `Storage/Batch/Category CSV`) | `onClick` | `super_admin` | Calls `buildSubmissionsCsvBlob`, `buildExcelTableBlob`, or `generatePrintReadySouvenirPdf` (Canvas+JPEG+jsPDF+QR) | `adminListSubmissions(pageSize: 200)` + `rpc_souvenir_admin_record_export` | Downloads file & logs export metadata (**capped at 200 rows!**) | `SouvenirManagementPortal.tsx` L405–485; `souvenirExport.ts` |
| Save Settings (`Feature Flags`, `Media Policy`, `Reader Settings`, Categories CRUD, Orphan Storage Purge) | `onClick` | `super_admin` | Validates ranges & IDs | `souvenir_settings` upsert, `souvenir_categories` upsert/delete, Storage `.list()` + `.remove()` | Updates global behavior across all portals | `SouvenirManagementPortal.tsx` L565–660 |

---

## 5. User Workflow and Business Logic

### 5.1 End-to-End Two-Stage Lifecycle & Status Transitions

```mermaid
flowchart TD
    A["Public Visitor Opens /souvenir -> Contribute"] --> B{"require_registered_mobile = true?"}
    B -- Yes --> C["Verify 11-digit BD Mobile via rpc_souvenir_lookup_eligible_registration"]
    C -- No match / Rate limit --> D["Blocked with Guidance Message"]
    C -- Match Selected --> E["Lock & Autofill Name, Batch, Type, Email"]
    B -- No --> F["Open Form + Scoped IndexedDB Draft Restore"]
    E --> F
    F --> G["Compose Story, Upload Photos/Voice, Solve Math CAPTCHA"]
    G --> H["Submit -> Upload Media + rpc_souvenir_submit_contribution"]
    H --> I[("moderation: pending / publication: unpublished")]

    I --> J{"Stage 1: Souvenir Staff Portal"}
    J -- "start_review / save_edit" --> K["moderation: under_review (Rev +1)"]
    K --> J
    J -- "request_correction" --> L["moderation: correction_requested"]
    L -- "Contributor unlocks via Tracking ID + Edit Token" --> M["Contributor Resubmits -> moderation: pending (Rev +1)"]
    M --> J
    J -- "reject" --> N["moderation: rejected / publication: unpublished"]
    J -- "approve (Stage 1 Max Authority)" --> O{"Already published live?"}
    O -- No --> P["moderation: approved / publication: waiting_for_publication"]
    O -- Yes --> Q["moderation: approved / publication: published (Snapshot preserved)"]

    P --> R{"Stage 2: Super Admin Portal & Editorial Studio"}
    R -- "Waiting Queue Publish / Studio Publish Edition" --> S["publication: published + Snapshot Saved"]
    R -- "request_correction / reject / unpublish" --> T["Returned / Unpublished / Waiting"]
    R -- "soft_delete" --> U["Recycle Bin (is_deleted = true)"]
    U -- "restore" --> I
    U -- "permanent_delete + Reason" --> V["Hard Deleted (Immutable Audit Preserved)"]
```

### 5.2 Immersive Reader Viewport & Hydration Workflow

```mermaid
flowchart LR
    Open["Click Open Book or ?read=ID"] --> Config{"immersive_mobile_reader = true?"}
    Config -- Yes --> Lock["Save scrollY, set inert on #root, lock html, pushState #souvenir-reader"]
    Config -- No --> Inline["Render Inline Book Stage"]
    Lock --> Solve["computeReaderLayoutDimensions(vw, vh, readerSettings)"]
    Inline --> Solve
    Solve --> Mode{"vw >= 1024 and vw > vh * 1.05 and desktop_double_page_mode?"}
    Mode -- Yes --> Double["Turn.js Double Spread (aspect <= 1.65)"]
    Mode -- No --> Single["Turn.js Single Page (Mobile / Portrait Tablet)"]
    Double --> Count{"pages.length > 36?"}
    Single --> Count
    Count -- Yes --> Lazy["Windowed Lazy Hydration (radius +/-3 folios; unload > 12 away)"]
    Count -- No --> Full["Hydrate All Folios Immediately"]
    Lazy --> Progress["On Turn: Save sessionStorage + rpc_souvenir_save_reading_progress"]
    Full --> Progress
```

### 5.3 Business Rules & Restrictions
1. **Strict Two-Stage Editorial Firewall**: Database constraint and `rpc_souvenir_staff_review_action` guarantee Souvenir Staff can never transition any item to `publication_status = 'published'` unless `v_keep_live` is true—meaning a previously published record stays frozen at its old `approved_content_snapshot` until Super Admin republishes (`20270509000000` L1027, L1061).
2. **Submission Editability Rules (`20270508010000`)**: Contributors can edit using `Tracking ID + Edit Token` only when `contributor_editing_enabled = true`, `is_deleted = false`, and status is not `published`, `rejected`, or `archived`.
3. **24-Hour Anti-Duplicate Fingerprint + Idempotency Key (`20270509030000`)**:
   - Retrying the same request with identical `client_submission_id` returns the existing record safely (`recoveredDuplicate: true`, without re-exposing the `editToken`).
   - Submitting a new request with identical `(lower(name)|mobile|lower(title)|lower(left(plain,300)))` within 24 hours triggers `DUPLICATE_SUBMISSION:<trackingId>`.
4. **Retention Policy for Attachments**: Staff with `replace_attachments` can only *insert* replacement attachments into `souvenir_attachments` (`is_deleted = false`); existing attachment rows and Storage objects are never deleted by Staff (`20270509000000` L576–584, L1000).
5. **Immutable Audit & Activity Logs**: Trigger `souvenir_prevent_log_mutation()` blocks all `UPDATE` and `DELETE` on `souvenir_audit_logs` and `souvenir_staff_activity` (`20270509000000` L257–275).
6. **Non-Interference Guarantee**: No Souvenir table or trigger alters `registrations_2027`, `guardian_registrations_2027`, `payment_transactions`, `donations_2027`, `admin_accounts`, or `staff_accounts`. Registered mobile lookup reads `registrations_2027` and `guardian_registrations_2027` strictly for `approved` + `paid`/`financially approved` rows and exposes minimal fields (`registrationId`, `fullName`, `mobileNumber`, `sscBatch`, `email`, `contributorType`, `distinctHint`).

---

## 6. Frontend Architecture

### 6.1 Pages & Component Hierarchy
- **Route Entry (`src/App.tsx`, `src/utils/navigation.ts`)**:
  - `App.tsx` lazy-loads `SouvenirPage` and passes `{ language, onLanguageChange: handleLanguageChange }`.
  - `SouvenirPage.tsx` parses URL (`subRoute`: `'public' | 'staff-login' | 'staff'`) and switches between:
    - `SouvenirStaffLogin.tsx`
    - `SouvenirStaffPortal.tsx`
    - Public view (`submit`, `read`, `track`): top bar + `SouvenirSubmitAndTrack.tsx` (uses `SouvenirRichEditor.tsx`) OR Flipbook DOM shell managed imperatively by `initSouvenirBook.ts` (`BOOK_DEMO` from `souvenirDemoData.ts`).
- **Admin Tab (`src/components/AdminDashboard.tsx`)**:
  - Lazy-loads `SouvenirManagementPortal.tsx` only when `activeTab === 'souvenirManagement' && isSuperAdminAccount`.
  - Child components: `SouvenirLayoutManager.tsx` (uses `SouvenirTemplateThumbnail.tsx` + `souvenirEditorialEngine.ts`), `SouvenirStaffManagementPanel.tsx`, `SouvenirSubmissionModal.tsx`, `souvenirExport.ts`.

### 6.2 State Management & Persistence
- **React Local State (`useState`/`useRef`)**: Drives active portal section, modal state, forms, filters, undo/redo stacks (`SouvenirRichEditor`: 25 steps; `SouvenirLayoutManager`: 30 steps).
- **IndexedDB (`src/utils/souvenirDraftStore.ts`)**: Persists contributor drafts (`plscf65_souvenir_local_drafts_v1`), scoped per `public:open` or verified `reg:<mobile>:<id>`, safely storing File/Blob images & audio.
- **`sessionStorage` Only**: Tracks current reader last folio (`plsc_souvenir_last_folio_v1`) and visitor progress key for the active session (`initSouvenirBook.ts`).
- **Strict Zero-`localStorage` Rule**: Verified by automated unit test #5 and #10 (`souvenirService.ts`, `initSouvenirBook.ts`, `souvenirDraftStore.ts`, `SouvenirStaffPortal.tsx`, `SouvenirStaffLogin.tsx` never store submissions or staff sessions in `localStorage`).
- **Supabase Realtime Subscriptions (`SouvenirService.subscribeRealtime`)**: Subscribes across `souvenir_submissions`, `souvenir_page_items`, `souvenir_settings`, `souvenir_notifications`, `souvenir_staff`, `souvenir_staff_permissions` depending on portal context.

### 6.3 Utility & Type Modules
- `src/types/souvenir.ts` (578 lines): Defines 25 `SouvenirPageTemplate` values, 7 `SouvenirVisualTheme` values, `SouvenirFeatureFlags`, `SouvenirReaderSettings`, `SouvenirMediaPolicy`, `SouvenirBookPresentationConfig`, `SouvenirSubmission`, `SouvenirAttachment`, `SouvenirStaffMember`, etc.
- `src/utils/souvenirMedia.ts` (533 lines): Magic-byte validators (`JPEG`, `PNG`, `WebP`, `HEIC`, `MP3`, `WAV`, `OGG`, `MP4/M4A`, `WEBM`, `PDF`, `DOCX/ZIP`, `DOC/OLE`), canvas WebP compression & EXIF stripping, `OfflineAudioContext` mono WAV downsampler, `resolvePlayableAudioUrl`, `sanitizeSouvenirHtml` (DOMPurify), `extractPlainTextFromHtml`, `formatBytes`, `formatDhakaDateTime`.
- `src/utils/souvenirEditorialEngine.ts` (832 lines): Defines `HERITAGE_VISUAL_THEMES` (7), `SOUVENIR_TEMPLATES` (25), heuristic classifier (`analyzeSubmissionForEditorial`), sentence/paragraph boundary continuation splitter (`computeContinuationSlices`), consecutive-template monotony breaker (`generateSmartAutoLayoutPlan`).
- `src/utils/souvenirReaderViewport.ts` (128 lines): Viewport solver (`computeReaderLayoutDimensions`), zoom clamp (`1.0–2.4`), pinch distance, and bounded lazy hydration window (`computeVisibleHydrationWindow`).

---

## 7. Backend Architecture

### 7.1 Dual Backend Topology (`souvenirService.ts` + Postgres RPCs + `souvenir-api` Edge Function)

| Channel | Used Actively By Frontend? | Responsibility | Key Endpoints / Functions |
| :--- | :--- | :--- | :--- |
| **Direct Supabase RPCs** (`supabase.rpc(...)`) | **Yes — Primary for all Public, Staff Review, & Admin Data Ops** | Atomic validated transactions via `SECURITY DEFINER` PL/pgSQL functions | `rpc_souvenir_get_public_config`, `refresh_captcha`, `lookup_eligible_registration`, `submit_contribution`, `track_status`, `verify_edit_access`, `contributor_update`, `public_catalog`, `public_toc`, `save_reading_progress`, `get_reading_progress`, `staff_*` (5 RPCs), `admin_*` (18 RPCs), `list_notifications`, `mark_notifications_read` |
| **Direct Supabase PostgREST Table Queries** | **Yes — Used in Admin Studio & Staff/Admin helpers** | CRUD on `souvenir_categories`, `souvenir_chapters`, `souvenir_pages`, `souvenir_settings`, `souvenir_editions`, `souvenir_publication_versions`, `souvenir_layout_revisions`, `souvenir_audit_logs`, `souvenir_export_logs`, `souvenir_submissions`, `souvenir_attachments` | Strictly RLS-protected (`souvenir_is_super_admin()` on writes & admin reads) |
| **Direct Supabase Storage SDK** | **Yes — Primary for all uploads & signed URLs** | Uploads WebP/audio/docs to `submissions/YYYY-MM/...` and cover art to `souvenir-cover-assets`; mints 600s signed URLs (`createSignedUrl`) for private preview | 6 buckets: `souvenir-images`, `souvenir-audio`, `souvenir-documents`, `souvenir-thumbnails`, `souvenir-originals`, `souvenir-cover-assets` |
| **Supabase Edge Function `supabase/functions/souvenir-api/index.ts`** (POST JSON, 1,667 lines) | **Active ONLY for Staff Auth & Staff Admin Lifecycle** | Requires `SUPABASE_SERVICE_ROLE_KEY` for Auth Admin operations + IP rate limits (`souvenir_lookup_rate_limits` / `souvenir_rate_limits`) | Active: `staff_login`, `staff_change_own_password`, `admin_create_staff`, `admin_reset_staff_password`, `admin_toggle_staff_status`, `admin_revoke_staff_sessions`, `admin_update_staff_profile`. Legacy unused public actions: `get_public_config`, `refresh_captcha`, `lookup_registration`, `get_public_catalog`, `create_signed_upload`, `submit_contribution`, `track_status`, `verify_edit_access`, `contributor_update`, `sign_public_attachment`. |

### 7.2 Authentication, Rate Limiting & Error Handling
- **Super Admin Check**: `public.souvenir_is_super_admin()` (`20270509020000` L17–25) wraps `COALESCE(public.is_super_admin_caller(), false) = true` to avoid SQL 3-valued `NULL` bugs.
- **Staff Auth Check**: `rpc_souvenir_staff_*` RPCs call `souvenir_current_staff_row()` checking `auth.uid() IS NOT NULL`, `status = 'active'`, `(expires_at IS NULL OR expires_at > now())`, and enforce `must_change_password = false`.
- **CAPTCHA HMAC Validation**: Both `souvenir-api` (using env `SOUVENIR_CAPTCHA_SECRET`) and Postgres RPCs (`plscf65_souvenir_v1` hardcoded salt in `20270509030000` L144, L438) sign SHA-256 digests with timestamp `v_ts` checked against a 30-minute TTL (`1800000ms`) + 60s clock skew tolerance.
- **Optimistic Locking**: `rpc_souvenir_staff_review_action` compares `p_expected_version` against `version_stamp` under `FOR UPDATE` row lock, raising `CONFLICT_MODIFIED:...` on mismatch.

---

## 8. Database Analysis

### 8.1 Complete Table Inventory (21 `souvenir_*` Tables + 6 Storage Buckets)

| Table Name | Migration Introduced | Purpose & Key Columns | Constraints & Indexes | RLS Summary |
| :--- | :--- | :--- | :--- | :--- |
| `souvenir_categories` | `20270508000000` | Editorial categories (`id` PK, `name_bn`, `name_en`, `seal_number`, `icon_glyph`, `sort_order`, `is_enabled`) | Default 8 categories seeded | `SELECT` public for enabled / super_admin; `ALL` super_admin |
| `souvenir_settings` | `20270508000000` | JSON key-value store (`key` PK, `value` JSONB): `souvenir_feature_flags`, `souvenir_media_policy`, `souvenir_book_presentation`, `_draft`, `_history`, `souvenir_reader_settings` | `updated_at` trigger | Public `SELECT` ONLY for `souvenir_feature_flags` & `souvenir_media_policy` (others fetched safely via RPC); `ALL` super_admin |
| `souvenir_editions` | `20270508000000` | Edition container (`id` UUID PK, `slug` UNIQUE, `edition_status` `draft\|published\|archived`, `version_number`) | 1 default edition seeded | `SELECT` published or super_admin; `ALL` super_admin |
| `souvenir_chapters` | `20270510000000` | Heritage chapters (`id` UUID PK, `edition_id` FK -> `editions`, `slug`, `visual_theme` 7 themes, `display_order`, `is_visible`) | `UNIQUE (edition_id, slug)`, `idx_souvenir_chapters_order` | `SELECT` visible on published edition / super_admin; `ALL` super_admin |
| `souvenir_pages` | `20270508000000`, ext. `20270510000000` | Flipbook folios (`id` UUID PK, `edition_id` FK, `page_number`, `layout_template` 25 templates, `chapter_id` FK -> `chapters`, `spread_group_id`, `visual_theme`, `page_kind`, `layout_metadata`, `is_visible`, `is_published`, `is_auto_generated`, `display_rank`) | `UNIQUE (edition_id, page_number)`, `idx_souvenir_pages_chapter` | `SELECT` visible & published / super_admin; `ALL` super_admin |
| `souvenir_submissions` | `20270508000000`, ext. `20270509*` | Core contributions (`id` UUID PK, `tracking_id` UNIQUE, `contributor_name`, `contributor_type`, `ssc_batch`, `mobile_number`, `email`, `title`, `category_id` FK, `content_html`, `content_plain`, `moderation_status` 6 states, `publication_status` 5 states, `approved_content_snapshot` JSONB, `assigned_page_id` FK, `display_position`, `is_featured`, `current_revision_number`, `version_stamp`, `assigned_to_staff_id` FK, `approved_by_staff_id` FK, `client_submission_id`, `registered_record_id`, `submission_fingerprint`, `is_deleted`) | `idx_souvenir_sub_waiting_pub`, `idx_souvenir_sub_assigned_staff`, `idx_souvenir_submissions_client_sub_id` (`WHERE client_submission_id IS NOT NULL`), plus public/moderation indexes | **Default Deny**; Direct `SELECT/ALL` strictly `souvenir_is_super_admin()` (public & staff go exclusively through hardened `SECURITY DEFINER` RPCs!) |
| `souvenir_attachments` | `20270508000000` | File metadata (`id` UUID PK, `submission_id` FK CASCADE, `attachment_role` `author_photo\|supporting_image\|audio\|document\|print_original`, `bucket_name`, `storage_path`, `thumbnail_path`, `print_original_path`, `mime_type`, size & dimension fields, `audio_duration_seconds`, `is_approved`, `is_deleted`) | Indexed by `submission_id`, `is_deleted` | Super Admin only (`rpc_*` projects safe subsets for public/staff) |
| `souvenir_revisions` | `20270508000000` | Content version log (`id` UUID PK, `submission_id` FK CASCADE, `revision_number`, `editor_role`, `editor_name`, `editor_id`, `title`, `content_html`, `attachment_ids`, `revision_status`, `change_summary`) | `UNIQUE (submission_id, revision_number)` | Super Admin only |
| `souvenir_edit_tokens` | `20270508000000` | SHA-256 hashes of contributor self-edit tokens (`submission_id` FK, `token_hash` UNIQUE, `mobile_last4`, `failed_attempts`, `locked_until`, `expires_at`, `revoked_at`) | Unique token_hash | Super Admin only (verified via `SECURITY DEFINER` RPCs) |
| `souvenir_page_items` | `20270508000000`, ext. `20270510000000` | M:N placement with continuation slicing (`edition_id` FK, `page_id` FK CASCADE, `submission_id` FK CASCADE, `position_rank`, `is_draft_only`, `part_index`, `part_total`, `char_offset_start`, `char_offset_end`, `is_featured_on_page`) | `UNIQUE (edition_id, page_id, submission_id)`, `idx_souvenir_page_items_lookup` | Super Admin only; published placements exposed via `rpc_souvenir_public_catalog` |
| `souvenir_publication_versions` | `20270508000000` | Immutable published layout snapshots (`edition_id` FK, `version_number`, `version_label`, `snapshot_json`, `is_active_public`) | `UNIQUE (edition_id, version_number)` | Super Admin only |
| `souvenir_layout_revisions` | `20270510000000` | Draft/Auto/Manual/Hybrid/Publish/Restore studio snapshots (`edition_id` FK, `revision_number`, `mode`, `snapshot_json`) | `UNIQUE (edition_id, revision_number)` | Super Admin only |
| `souvenir_processing_jobs` | `20270508000000` | Media job log (`submission_id` FK, `attachment_id` FK, `job_type`, `status`, metrics) | Status index | Super Admin only |
| `souvenir_audit_logs` | `20270508000000` | Global immutable audit trail (`actor_type`, `actor_id`, `action`, `resource_type`, `resource_id`, `previous_state`, `new_state`, `reason`) | **Trigger `trg_souvenir_audit_immutable` blocks UPDATE/DELETE** | Super Admin only |
| `souvenir_export_logs` | `20270508000000` | Export artifact history (`export_type`, `row_count`, `file_name`, `filters_json`) | Super Admin only | Super Admin only |
| `souvenir_rate_limits` & `souvenir_lookup_rate_limits` | `20270508000000` / `20270509030000` | Sliding-window hit counters (`bucket_key` PK, `hit_count`, `window_started_at`) | PK on `bucket_key` | Denied to `anon`/`authenticated`; `service_role`/definer only |
| `souvenir_roles`, `souvenir_permissions`, `souvenir_role_permissions` | `20270509000000` | 6 seeded Staff roles & 12 seeded granular editorial permissions + M:N defaults | PKs + Cascade FKs | `SELECT` Super Admin or Active Staff; write Super Admin |
| `souvenir_staff` | `20270509000000` | Isolated staff profile (`id` UUID PK, `staff_code` UNIQUE, `auth_user_id` UNIQUE, `login_id` UNIQUE, `auth_email` UNIQUE, `classification` `teacher\|student`, `role_id` FK, `status`, `must_change_password`, `expires_at`, `failed_login_attempts`, `locked_until`) | `idx_souvenir_staff_login_lower`, `idx_souvenir_staff_status_class` | Super Admin `ALL`; Staff `SELECT` own active row |
| `souvenir_staff_permissions` | `20270509000000` | Per-staff permission overrides (`(staff_id, permission_key)` PK, `granted` BOOLEAN) | Composite PK | Super Admin `ALL`; Staff `SELECT` own active overrides |
| `souvenir_staff_assignments` | `20270509000000` | Assignment of submission or category to staff (`submission_id` FK, `category_id` FK, `staff_id` FK, `deadline`, `is_active`) | `CHECK (submission_id IS NOT NULL OR category_id IS NOT NULL)` | Super Admin `ALL`; Staff `SELECT` own |
| `souvenir_staff_activity` | `20270509000000`, fix `20270509020000` | Staff action ledger (`staff_id` UUID, `submission_id` UUID — FKs dropped so hard delete never collides with immutability trigger) | **Trigger `trg_souvenir_staff_act_immutable` blocks UPDATE/DELETE** | Super Admin `SELECT`; Staff `SELECT` own if `view_own_activity` |
| `souvenir_notifications` | `20270509000000` | In-app notifications (`recipient_type` `super_admin\|staff`, `recipient_staff_id` FK, `event_type`, `submission_id` FK, `is_read`) | Partial indexes on unread super_admin & staff | Super Admin `ALL`; Staff `SELECT`/`UPDATE(is_read)` own |
| `souvenir_reading_progress` | `20270512000000` | Cloud bookmarking (`visitor_key` PK 12–128 chars scoped `reg:%` or `staff:%`, `last_folio` 1–10000, `total_folios`) | Check constraints on key & folio bounds | Super Admin `ALL`; Public/Staff via RPCs only |

### 8.2 Database Entity-Relationship Diagram

```mermaid
erDiagram
    SOUVENIR_EDITIONS ||--o{ SOUVENIR_CHAPTERS : "contains"
    SOUVENIR_EDITIONS ||--o{ SOUVENIR_PAGES : "has"
    SOUVENIR_EDITIONS ||--o{ SOUVENIR_PUBLICATION_VERSIONS : "snapshots"
    SOUVENIR_EDITIONS ||--o{ SOUVENIR_LAYOUT_REVISIONS : "draft_revisions"
    SOUVENIR_CHAPTERS ||--o{ SOUVENIR_PAGES : "groups"
    SOUVENIR_CATEGORIES ||--o{ SOUVENIR_SUBMISSIONS : "categorizes"
    SOUVENIR_PAGES ||--o{ SOUVENIR_PAGE_ITEMS : "places"
    SOUVENIR_SUBMISSIONS ||--o{ SOUVENIR_PAGE_ITEMS : "appears_in_slices"
    SOUVENIR_SUBMISSIONS ||--o{ SOUVENIR_ATTACHMENTS : "has_media"
    SOUVENIR_SUBMISSIONS ||--o{ SOUVENIR_REVISIONS : "version_history"
    SOUVENIR_SUBMISSIONS ||--o{ SOUVENIR_EDIT_TOKENS : "self_edit_auth"
    SOUVENIR_SUBMISSIONS ||--o{ SOUVENIR_STAFF_ASSIGNMENTS : "assigned_via"
    SOUVENIR_CATEGORIES ||--o{ SOUVENIR_STAFF_ASSIGNMENTS : "category_scope"
    SOUVENIR_ROLES ||--o{ SOUVENIR_ROLE_PERMISSIONS : "default_perms"
    SOUVENIR_PERMISSIONS ||--o{ SOUVENIR_ROLE_PERMISSIONS : "grants"
    SOUVENIR_ROLES ||--o{ SOUVENIR_STAFF : "role_of"
    SOUVENIR_STAFF ||--o{ SOUVENIR_STAFF_PERMISSIONS : "custom_overrides"
    SOUVENIR_PERMISSIONS ||--o{ SOUVENIR_STAFF_PERMISSIONS : "overridden"
    SOUVENIR_STAFF ||--o{ SOUVENIR_STAFF_ASSIGNMENTS : "assigned_to"
    SOUVENIR_STAFF ||--o{ SOUVENIR_NOTIFICATIONS : "receives"
    SOUVENIR_SUBMISSIONS ||--o{ SOUVENIR_NOTIFICATIONS : "references"
```

---

## 9. Souvenir Content Management Audit

| Capability | Status | Exact Implementation & Gaps |
| :--- | :--- | :--- |
| **Book / Edition Creation** | **Partial (Single Default Edition)** | One default edition (`id` seeded in `20270508000000`) is fetched via `ORDER BY (edition_status = 'published') DESC, version_number DESC LIMIT 1`. There is **no UI** in Admin to create or switch between multiple distinct book editions; all studio work mutates the active edition + `souvenir_publication_versions` snapshots. |
| **Pages & Sections (Chapters)** | **Implemented** | `SouvenirLayoutManager.tsx` creates, edits, duplicates, toggles visibility, reorders, and deletes `souvenir_pages` (with `page_kind` editorial/cover/chapter/gallery/back) and full CRUD on `souvenir_chapters`. |
| **Text & Rich Formatting** | **Implemented** | `SouvenirRichEditor.tsx` (`contentEditable` + DOMPurify) + multi-page story slicing (`computeContinuationSlices` in `souvenirEditorialEngine.ts`) split long stories cleanly across pages by character offsets (`charOffsetStart`/`charOffsetEnd`). *Gap*: Pasted/inserted inline editor images embed as base64 data URLs rather than uploaded Storage assets. |
| **Images & Voice Media** | **Implemented (Images & Audio) / Incomplete (Documents)** | Images compress to WebP + 400px thumb + optional print original; Audio records/uploads as WebM/MP4/WAV; Cover assets upload to `souvenir-cover-assets`. **Gap**: Document attachments (`PDF`/`DOCX`/`DOC`) lack any file-picker input in `SouvenirSubmitAndTrack.tsx`. |
| **Covers & Templates** | **Implemented** | 25 page templates + 7 heritage themes + SVGs in `SouvenirTemplateThumbnail.tsx`; 7-layer artistic cover designer with Draft / Publish / Restore History in `SouvenirLayoutManager.tsx` (`cover` sub-tab). |
| **Page Ordering & Assignment** | **Implemented** | Drag-and-drop & rank arrows for pages (`display_rank`) and submissions inside pages (`position_rank`), Smart Auto Layout generator, local Undo/Redo (`max 30`), and atomic `rpc_souvenir_admin_apply_editorial_plan`. |
| **Preview Functionality** | **Implemented** | Live preview toggle inside `SouvenirRichEditor`, inline submission preview in Staff & Admin modals, studio page preview cards, and instant Flipbook reader after publishing. |
| **PDF Generation (Print Book)** | **Implemented with Gaps** | `generatePrintReadySouvenirPdf` (`souvenirExport.ts`) renders A4 cover page, TOC, article folios, and `qrcode` links for audio entries using HTML5 Canvas -> JPEG -> `jsPDF`. **Gaps**: Never renders contributor/supporting photos inside the PDF; TOC breaks early (`y > PAGE_H - 130`) instead of multi-page TOC; capped at 200 rows fetched by portal. |
| **Downloading, Sharing & Publishing** | **Implemented with Caps** | Shareable deep links (`?read=SUV-2027-XXXXXX`) + clipboard copy; CSV/XLS/PDF downloads (truncated at 200 rows); Stage-2 Edition Publishing + version rollback. |

---

## 10. Permissions and Security Analysis

### 10.1 Verified Positive Security Controls
1. **Strict Database Isolation (`souvenir_is_super_admin()`)**: Fixed SQL 3-valued `NULL` evaluation risk from earlier `is_super_admin_caller()` (`20270509020000`).
2. **RLS Default-Deny on PII & Staff Tables**: `souvenir_submissions`, `souvenir_attachments`, `souvenir_edit_tokens`, `souvenir_audit_logs`, `souvenir_lookup_rate_limits` have zero `anon` `SELECT` access; Staff RPC `rpc_souvenir_staff_get_submission` explicitly omits contributor `mobile_number` and `email` (`20270509000000` L851).
3. **XSS Sanitization & Formula Injection Defense**: Client editors sanitize with `DOMPurify` whitelist (`sanitizeSouvenirHtml`), DB strips `<script>` and `javascript:`, CSV export prepends `'` on `=`, `+`, `-`, `@`, `\t`, `\r` (`souvenirExport.ts` L41–44).
4. **Magic-Byte Attachment Inspection & EXIF Stripping**: Client validates binary headers (`JPEG`, `PNG`, `WebP`, `HEIC`, `MP3`, `WAV`, `OGG`, `MP4`, `WEBM`, `PDF`, `ZIP/DOCX`, `OLE/DOC`) and redraws images to WebP canvas.
5. **Immutable Audit Logs**: `trg_souvenir_audit_immutable` and `trg_souvenir_staff_act_immutable` prevent tampering.

### 10.2 Confirmed Security Vulnerabilities & Risks (With Code Evidence)

| Severity | Finding | Code Evidence | Impact & Remediation |
| :--- | :--- | :--- | :--- |
| **HIGH** | **Unauthenticated Direct Storage Upload & Missing Server MIME/Magic-Byte Enforcement** | Migration `20270508010000` L540–558 grants `anon` direct `INSERT` to `storage.objects` for `submissions/%`; `SouvenirService.uploadMediaAsset()` (`souvenirService.ts` L184–245) uploads directly without calling `souvenir-api` (`create_signed_upload`). | Any external script can bypass `souvenirMedia.ts` client checks and flood Storage buckets under `submissions/` up to bucket limits without CAPTCHA or rate limiting. *Fix*: Route uploads through signed upload URLs minted by rate-limited Edge Function or validate attachment links tightly on submit + scheduled purge. |
| **HIGH** | **PostgREST `.or()` Filter Interpolation in `souvenir-api` `staff_login`** | `supabase/functions/souvenir-api/index.ts` L1027: `.or(\`login_id.ilike.${lowerLogin},display_email.ilike.${lowerLogin},auth_email.ilike.${lowerLogin}\`)` | Unsanitized `rawLoginId` containing `,` or `.` can alter the PostgREST `.or()` expression. *Fix*: Reject/escape characters outside `[a-z0-9@._+-]` or perform separate `.eq()`/`.ilike()` queries. |
| **HIGH** | **Undeclared `serviceKey` Fallback (`ReferenceError`) in `staff_login`** | `supabase/functions/souvenir-api/index.ts` L246 declares `serviceRoleKey`, but L1043 writes: `Deno.env.get('SUPABASE_ANON_KEY') \|\| Deno.env.get('SUPABASE_PUBLISHABLE_KEY') \|\| serviceKey`. | If `SUPABASE_ANON_KEY` & `SUPABASE_PUBLISHABLE_KEY` are absent in Deno env, `staff_login` crashes with `ReferenceError: serviceKey is not defined`. *Fix*: Change `serviceKey` to `serviceRoleKey`. |
| **MEDIUM** | **Hardcoded Static CAPTCHA Salt in Client-Visible SQL Migration & Deterministic Hash** | `supabase/migrations/20270509030000` L144 & L438: `extensions.digest((v_a + v_b)::text \|\| ':' \|\| v_ts::text \|\| ':plscf65_souvenir_v1', 'sha256')`. Also `rpc_souvenir_submit_contribution` allows `p_attachments` arbitrary paths without verifying the uploader owns the submission. | Because `'plscf65_souvenir_v1'` is static in repo migrations (unlike `souvenir-api`'s env `SOUVENIR_CAPTCHA_SECRET`), anyone inspecting the repo can forge valid CAPTCHA tokens for arbitrary timestamps. *Fix*: Move secret to Postgres Vault / GUC setting or route submissions through `souvenir-api`. |
| **MEDIUM** | **Weak DB-Side HTML Regex Fallback & Unbounded `p_content_html` Payload** | `20270509030000` L365–366, L532–533 caps `v_plain` at `25000`, leaves `v_html` uncapped, and only strips `<script>` and `javascript:` via regex (not `onerror=`/`<iframe>`/`<svg>`). Also `souvenirMedia.ts` L487 allows `img` `src` (base64 data URIs) + `style`. | Direct RPC callers can store huge/malformed HTML payloads in DB, relying solely on every reader UI calling `sanitizeSouvenirHtml` (`DOMPurify`). *Fix*: Enforce length cap on `v_html` & strip `on*=` attributes in DB; disallow inline base64 images via `SouvenirRichEditor` callback upload. |
| **MEDIUM** | **Unescaped `ILIKE` Wildcards in Search Queries** | `rpc_souvenir_public_catalog`, `rpc_souvenir_public_toc`, `rpc_souvenir_staff_list_submissions`, `rpc_souvenir_admin_staff_directory` concatenate raw `v_search` into `ILIKE '%' \|\| v_search \|\| '%'`. | Searching `%` or `_` triggers wildcard full-table scans (`ReDoS`-like DB CPU spike at 5k+ rows). *Fix*: Escape `%`, `_`, `\` before `ILIKE`. |
| **LOW** | **Missing `X-Robots-Tag: noindex` on `/souvenir/staff*` & Public `souvenir_storage_public_read_published` Enumeration** | `vercel.json` L56–68 adds `noindex` on `/admin`, `/dashboard`, `/staff`, `/moderator`, `/finance`, `/registration` — missing `/souvenir/staff*`. Storage policy `souvenir_storage_public_read_published` lets `anon` read approved objects by path. | Search engines may index `/souvenir/staff-login`. *Fix*: Add `/souvenir/staff(.*)` to `vercel.json` `noindex` headers. |

---

## 11. Integrations and Dependencies

- **Internal PLSC Site Coupling**:
  - Reads `registrations_2027` & `guardian_registrations_2027` strictly read-only in `rpc_souvenir_lookup_eligible_registration` & `rpc_souvenir_submit_contribution` (`20270509030000`).
  - Uses `is_super_admin_caller()` (defined in `20270305000000`), `AdminDashboard.tsx` (`souvenirManagement` tab gated via `PORTAL_ROLE_CONFIGS.super_admin` in `src/types/index.ts`), `Header`/`Footer`/`HomePage`/`App.tsx` routing & translations (`src/i18n/translations.ts`).
- **NPM Dependencies (`package.json`)**:
  - `react` `^19.0.1`, `react-dom` `^19.0.1`
  - `@supabase/supabase-js` `^2.119.0` (bundled into `vendor-supabase`)
  - `dompurify` `^3.4.17` (`vendor-dompurify`)
  - `jspdf` `^4.2.1` (`vendor-pdf`)
  - `qrcode` `^1.5.4` (`vendor-qr`)
  - `lucide-react` `^0.546.0` (`vendor-icons`)
  - Dev/Test: `vite` `8.3.0`, `@tailwindcss/vite` `4.3.3`, `tsx`, `jsdom`, `@playwright/test` `^1.65.2`.
- **Vendored Static Assets (`public/assets/souvenir/`)**:
  - `vendor/jquery.min.js` + `vendor/turn.js` (loaded dynamically via `<script>` tags in `initSouvenirBook.ts`)
  - `cover/desktop-bg.webp`, `cover/mobile-bg.webp` (plus `/assets/school_logo.png` & `/assets/homepage/hero_panorama.jpg`)
  - `audio/cover-open.mp3`, `audio/page-flip.mp3`
  - `images/sample-01.jpg` through `images/sample-20.jpg`
- **Hosting & Security Header Configurations**:
  - `vercel.json`: Sets `Permissions-Policy: camera=(), microphone=(self), geolocation=()`.
  - `netlify.toml` (L12) & `vite.config.ts` (L48): Set `Permissions-Policy: camera=(), microphone=(), geolocation=()` (conflict with voice recording!).
  - `index.html` CSP: Permits `'self'`, `https://*.supabase.co`, `wss://*.supabase.co`, `blob:`, `data:`, `mediastream:`.

---

## 12. Performance Analysis

1. **Flipbook Reader Scalability (`initSouvenirBook.ts`, `souvenirReaderViewport.ts`)**:
   - **Strength**: Windowed lazy folio hydration keeps DOM nodes bounded (`<= 8` `.folio-page` shells hydrated at 5,000 entries, verified by E2E test #3 & unit test #20).
   - **Bottleneck**: `SouvenirPage.tsx` L148–185 loads the entire published catalog upfront by looping `rpc_souvenir_public_catalog(pageSize: 200)` up to 30 pages (`6,000` full HTML records + individual `createSignedUrl` storage requests per attachment!). On a book with 2,000 submissions containing 2 photos each, initial load performs **10 sequential RPC pages + thousands of Storage signed-URL requests** (or batch calls), even though `rpc_souvenir_public_toc` was explicitly built in `20270510000000` for lightweight indexing and is **never called for reader lazy pagination** (`getPublicToc` exists in `souvenirService.ts` L375 but is unused by `SouvenirPage`).
2. **Duplicated Unassigned Entry Measurement in `buildLivePages`**: When any entry lacks an explicit page assignment, `initSouvenirBook.ts` re-measures ALL entries (not just unassigned ones), inflating DOM work and duplicating pages (Bug #4 below).
3. **Database Queries**: Partial & composite indexes (`idx_souvenir_sub_waiting_pub`, `idx_souvenir_sub_assigned_staff`, `idx_souvenir_page_items_lookup`, `idx_souvenir_notif_admin`) keep staff/waiting/layout queries fast, though `ILIKE '%...%'` without trigram (`pg_trgm`) GIN indexes will scan sequentially at high volume.
4. **Bundle Optimization**: `vite.config.ts` isolates `vendor-pdf`, `vendor-dompurify`, `vendor-qr`, `vendor-supabase`, and `vendor-icons`; `SouvenirPage` and `SouvenirManagementPortal` are lazy-loaded so the homepage bundle pays zero penalty.

---

## 13. Bugs and Missing Functionality

| ID | Severity | Title & Root Cause | Affected File(s) & Lines | Impact | Recommended Solution |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **B-01** | **HIGH** | **Homepage Post-Event Souvenir CTA Navigates to Notices** (`onNavigate('notices')` inside button displaying `{t.btnReadSouvenir}`) | `src/components/HomePage.tsx` L806–812 | Users clicking "Explore Souvenir & Memories" on the post-event card are sent to the Notices page instead of `/souvenir`. | Change `onNavigate('notices')` to `onNavigate('souvenir')`. |
| **B-02** | **HIGH** | **Voice Recording Blocked on Vite Dev/Preview & Netlify** (`Permissions-Policy` sets `microphone=()`) | `vite.config.ts` L48, `netlify.toml` L12 (vs `vercel.json` L26) | `navigator.mediaDevices.getUserMedia` throws `NotAllowedError` in local dev, preview, Playwright audio tests, and Netlify deployments. | Update both files to `microphone=(self)`. |
| **B-03** | **HIGH** | **Document Upload UI Completely Missing in Submit Form** (`docItem` state, IDB save/restore, and remove button exist, `validateDocumentFile` exists, but zero `<input type="file">` to select PDF/DOCX/DOC) | `src/components/souvenir/SouvenirSubmitAndTrack.tsx` L160, L923, L2217–2226 | Contributors cannot attach PDF/DOCX/DOC files despite documented support & media policy configuration. | Add `<input type="file" accept=".pdf,.doc,.docx">` wired to `validateDocumentFile` and `setDocItem`. |
| **B-04** | **HIGH** | **`buildLivePages` Duplicates All Assigned Entries Into Overflow Pages** (checks `unassigned.length > 0`, then calls `measurePages('memories', width, height)` which iterates over ALL `entries`) | `src/components/souvenir/initSouvenirBook.ts` L2458–2478, L2108–2129 | Any mix of studio-assigned pages and 1+ unassigned published entry causes every already-assigned entry to appear twice in the flipbook. | Filter `measurePages` to iterate strictly over `unassigned` items on overflow. |
| **B-05** | **HIGH** | **Edge Function `souvenir-api` Undefined `serviceKey` + Unescaped `.or()` Filter** | `supabase/functions/souvenir-api/index.ts` L1027, L1043 | `staff_login` throws `ReferenceError` if `SUPABASE_ANON_KEY`/`PUBLISHABLE_KEY` are unset; crafted login strings manipulate PostgREST `.or()`. | Replace `serviceKey` with `serviceRoleKey`; validate/escape `lowerLogin`. |
| **B-06** | **MEDIUM** | **Admin Exports Silently Truncated at 200 Rows & Miss Audit/Images/Multi-Page TOC** (`adminListSubmissions({ pageSize: 200 })`, `batch_report` & `category_report` skip `adminRecordExportArtifact`, `generatePrintReadySouvenirPdf` ignores images & stops TOC at single page `y > PAGE_H - 130`) | `SouvenirManagementPortal.tsx` L405–485; `souvenirExport.ts` L243–363 | Once submissions > 200, CSV/Excel/PDF exports silently drop records; print PDFs lack submitted photos and clip long TOCs. | Paginate `adminListSubmissions` across all pages during export, add multi-page TOC break + Canvas image drawing in `souvenirExport.ts`, and log all 6 export types. |
| **B-07** | **MEDIUM** | **Custom Categories Ignored in Flipbook Index Filter & Haystack** (`renderIndexFilterDialog`, `entrySearchHaystack`, `categoryStamp` read static `CATEGORIES` instead of DB `activeCategoryMap`) | `src/components/souvenir/initSouvenirBook.ts` L1039, L1822, L1976 | New categories added in Admin do not appear in Reader Index category filter dropdown or search haystack. | Build Index category options & labels dynamically from `activeCategoryMap`. |
| **B-08** | **MEDIUM** | **Staff Portal Realtime Events Trigger Full-Screen Auth Flash** (`subscribeRealtime` invokes `loadWorkspace()` which sets `setCheckingAuth(true)`) | `src/components/souvenir/SouvenirStaffPortal.tsx` L150, L220–225, L356 | Whenever any submission/notification changes in DB, active reviewers lose scroll/UI context behind `"Verifying editorial credentials..."`. | Pass a `silentRefresh` flag so Realtime refreshes skip `setCheckingAuth(true)`. |
| **B-09** | **MEDIUM** | **Staff Portal Dashboard Dual-Render & Sticky `assignedOnly` Filter** (`activeTab === 'dashboard'` renders both summary cards and list; clicking card 8 sets `assignedOnly = true` without resetting on other tabs) | `SouvenirStaffPortal.tsx` L657–682, L732, L974 | Confusing tab behavior where `assignedOnly` silently filters unrelated tabs (`all`, `approved`, etc.). | Reset `assignedOnly(false)` when switching away from assigned view. |
| **B-10** | **MEDIUM** | **Stale `section` Closure in Admin Portal Realtime Effect** (`useEffect` has `[subscribeRealtime]` or empty deps capturing initial `section`) | `src/components/admin/souvenir/SouvenirManagementPortal.tsx` L213–217 | Realtime updates refresh only dashboard/queue/list for the stale initial section value rather than the currently active tab. | Store `section` in a `useRef` read inside the Realtime callback. |
| **B-11** | **MEDIUM** | **Inline Rich Editor Images Bloat `contentHtml` as Base64 Data URLs** (`SouvenirRichEditor` called without `onInlineImageInsert` across all 3 forms) | `SouvenirRichEditor.tsx` L118–131; `SouvenirSubmitAndTrack.tsx` L2044 | Pasting/inserting inline photos injects megabytes of base64 text directly into Postgres `content_html` & catalog RPC payloads. | Wire `onInlineImageInsert` to upload compressed WebP blobs to `souvenir-images` and insert URLs/attachments. |
| **B-12** | **LOW** | **Dead Legacy Flipbook Writer HTML/JS Overhead** (`<section data-sb-id="writer">` is permanently unreachable because `onRequestSubmitMode` redirects `'writer'` clicks to React `'submit'`) | `SouvenirPage.tsx` L222–225, L867–1052; `initSouvenirBook.ts` L2968–2975, L3033 | ~200 lines of hidden DOM + event listeners + unused voice/photo code execute on mount; if ever opened, `saveEntry` only saves to RAM. | Either remove legacy `writer` DOM/JS cleanly or keep strictly test-flagged. |
| **B-13** | **LOW** | **Main Header & Mobile Bottom Nav Lack Any Entry Link to `/souvenir`** | `src/components/Header.tsx`, `src/components/MobileBottomNav.tsx` | Visitors only find `/souvenir` from mid-homepage, footer, or direct URL. | Add Souvenir Book navigation item if desired in main site UX. |
| **B-14** | **LOW** | **Multi-Edition Management UI Missing + Unused `rpc_souvenir_public_toc`** | `SouvenirLayoutManager.tsx`, `SouvenirPage.tsx` | Admins cannot create Edition #2 in UI; Public Reader pulls full catalog pages up to 6,000 items instead of utilizing lightweight `getPublicToc()`. | Add edition switcher in Studio; wire TOC RPC for lazy search index. |

---

## 14. Testing and Verification

### 14.1 Existing Test Coverage & Observed Execution Results
Two dedicated Souvenir test suites exist in the repository:
1. **Unit & Integration Test Suite**: `src/utils/souvenirSystem.test.ts` (776 lines, **22 tests**)
   - **Command Executed (Read-Only)**: `npx tsx --test src/utils/souvenirSystem.test.ts`
   - **Observed Result**: **`22` passed, `0` failed, `0` skipped** (`duration_ms: 1146.33ms`). Verified RBAC isolation, DOMPurify XSS sanitization, binary magic-byte checks, CSV formula-injection neutralization, zero `localStorage` usage, Safari/WebM audio validation + `vercel.json` check, deep-link/clipboard checks, progress & Thank You UI markers, child routes (`/souvenir/staff-login`, `/souvenir/staff`), Staff two-stage isolation, Bangla digit/mobile normalizers, IDB draft scopes, non-fallback CAPTCHA rules, 25 templates & CSS scoping, 2,200-item Smart Auto Layout benchmark (`<1500ms`), SQL migration checks, 7-layer cover assets, viewport solver across 26 viewports, 5,000-item hydration window (`<= 7` folios), reader settings SQL, and React↔DOM bilingual sync in JSDOM.
2. **TypeScript Typecheck**: `npm run lint` (`tsc --noEmit`)
   - **Command Executed (Read-Only)**: `npm run lint`
   - **Observed Result**: Exited cleanly with **code `0`** (zero TypeScript errors).
3. **Playwright E2E Suite**: `tests/e2e/souvenirReader.spec.ts` (445 lines, **4 E2E tests** across `chromium`, `webkit`, `firefox`)
   - **Status**: **Not executed** in this sandboxed audit (`Run-time Playwright browser launch against live dev/preview server was not triggered`). Code inspection shows it mocks `rpc_souvenir_get_public_config` & `rpc_souvenir_public_catalog` and asserts 29 responsive viewports, zero horizontal overflow, >=44px `X` button, scroll restoration, swipe/zoom/Continue Reading/Back/Escape, 5,000-entry lazy DOM bounds (`<= 8` mounted pages), `immersive_mobile_reader = false` fallback, and homepage regression guard.
   - *Gap*: No unit/E2E runtime tests exercise live Supabase DB RPCs, `souvenir-api` Edge Function (`staff_login`!), `SouvenirSubmitAndTrack` document upload, `SouvenirManagementPortal` 200+ export pagination, or `HomePage` post-event button navigation!

### 14.2 Recommended Verification Matrix (Functional, Edge Case, Security)
- **Functional**: Verify `HomePage` post-event button opens `/souvenir`; verify voice recording works under Vite dev/Netlify headers; verify document upload end-to-end; verify `buildLivePages` with 10 assigned + 3 unassigned published items shows 13 unique items (no duplicates).
- **Edge Case**: Verify 250+ submissions export completes all rows in CSV/XLS/PDF; verify PDF with 40+ items paginates TOC & embeds photos; verify optimistic concurrency lock (`CONFLICT_MODIFIED`) between two concurrent Staff tabs.
- **Security**: Penetration-test `souvenir-api` `staff_login` with special PostgREST characters (`,.()`); attempt calling `rpc_souvenir_staff_review_action` with `p_action = 'approve_publish'` (must reject); verify non-super-admin Portal Staff gets denied on all `rpc_souvenir_admin_*`; verify anonymous storage upload restrictions once hardened.

---

## 15. Complete Reconstruction Blueprint

A developer or AI coding assistant can reconstruct the exact Souvenir Book module from scratch using this specification:

### 15.1 Step-by-Step Implementation Roadmap
1. **Database & Storage Foundation**:
   - Create all 21 `souvenir_*` tables (`categories`, `settings`, `editions`, `chapters`, `pages`, `submissions`, `attachments`, `revisions`, `edit_tokens`, `page_items`, `publication_versions`, `layout_revisions`, `processing_jobs`, `audit_logs`, `export_logs`, `rate_limits`, `lookup_rate_limits`, `roles`, `permissions`, `role_permissions`, `staff`, `staff_permissions`, `staff_assignments`, `staff_activity`, `notifications`, `reading_progress`).
   - Create 6 Storage buckets (`souvenir-images`, `souvenir-audio`, `souvenir-documents`, `souvenir-thumbnails`, `souvenir-originals`, `souvenir-cover-assets`).
   - Implement `souvenir_is_super_admin()`, `souvenir_current_staff_row()`, `souvenir_staff_has_permission()`, `souvenir_staff_can_access_submission()`, log immutability triggers, and all 35+ `SECURITY DEFINER` RPCs enforcing strict Stage-1 (`waiting_for_publication`) vs Stage-2 (`published`) separation.
2. **Edge Function (`supabase/functions/souvenir-api`)**:
   - Deploy Deno handler with CORS allowlist, IP rate limiting, `staff_login` (using sanitized queries & valid `serviceRoleKey` / anon key), `staff_change_own_password`, and Super Admin `auth.admin.*` staff lifecycle endpoints (`create`, `reset_password`, `toggle_status`, `revoke_sessions`, `update_profile`).
3. **Domain Types, Sanitization, Media & Draft Utilities**:
   - Implement `src/types/souvenir.ts` (all entities, 25 templates, 7 visual themes, default settings).
   - Implement `souvenirMedia.ts` (magic-byte inspection, WebP canvas compression + EXIF strip + 400px thumbnails, `OfflineAudioContext` mono WAV compression, DOMPurify `sanitizeSouvenirHtml`).
   - Implement `souvenirDraftStore.ts` (IndexedDB `plscf65_souvenir_local_drafts_v1`, Bangla digit & BD mobile normalizers).
   - Implement `souvenirEditorialEngine.ts` (25 template descriptors, `computeContinuationSlices`, `generateSmartAutoLayoutPlan`) and `souvenirReaderViewport.ts` (`computeReaderLayoutDimensions`, `clampZoomScale`, `computeVisibleHydrationWindow`).
4. **Unified Service Layer (`souvenirService.ts`)**:
   - Expose typed methods wrapping all RPCs, RLS-scoped table queries, direct/signed Storage uploads, Realtime subscriptions (`postgres_changes`), and Edge Function calls without `localStorage`.
5. **Public Module UI (`SouvenirPage.tsx`, `initSouvenirBook.ts`, `souvenirBook.css`, `SouvenirSubmitAndTrack.tsx`, `SouvenirRichEditor.tsx`)**:
   - Build scoped `.souvenir-book-shell` CSS + 7-layer artistic hardcover stage + Turn.js reader engine with immersive overlay (`inert`, scrollY restoration, lazy folio windowing, pinch/swipe/zoom, audio SFX/voice, Continue Reading, TOC Index filter modal, Entry Share modal).
   - Build `SouvenirSubmitAndTrack` with optional verified mobile lookup, IDB draft auto-save/restore, rich text editor, photo/audio/**document** uploaders, SHA-256 math CAPTCHA, idempotent retry (`client_submission_id`), SVG upload progress, Thank You receipt (`Tracking ID` + `Edit Token`), and self-edit workflow.
6. **Isolated Staff Portal (`SouvenirStaffLogin.tsx`, `SouvenirStaffPortal.tsx`)**:
   - Route `/souvenir/staff-login` & `/souvenir/staff`, enforce `mustChangePassword` gate, build 9-tab workspace with optimistic `versionStamp` concurrency and zero publish/delete/PII privileges.
7. **Super Admin Portal (`SouvenirManagementPortal.tsx`, `SouvenirLayoutManager.tsx`, `SouvenirStaffManagementPanel.tsx`, `souvenirExport.ts`)**:
   - Gate behind `super_admin` (`AdminDashboard` tab `souvenirManagement`). Implement 17-section console, Waiting Queue, Studio (`Auto/Hybrid/Manual` layout, chapters, 25 templates, cover designer), Staff RBAC Matrix, Orphan Storage Purge, and Export tools (paginated CSV/XLS/jsPDF-with-photos-and-QR).
8. **Verification Gate**:
   - Run `tsc --noEmit`, `tsx --test src/utils/souvenirSystem.test.ts`, and Playwright E2E across mobile/tablet/desktop/ultra-wide viewports.

### 15.2 Mandatory Acceptance Criteria for Reconstruction
- Zero usage of `localStorage` for submissions, drafts, or staff credentials.
- Non-super-admin portal accounts (`admin`, `moderator`, `finance_manager`, `registration_officer`) rejected at both UI and DB (`souvenir_is_super_admin()`).
- Souvenir Staff cannot publish (`publication_status` stops at `waiting_for_publication`), delete, view contributor `mobile_number`/`email`, or open Layout Studio.
- Immersive reader scales across 320px–3840px with zero horizontal scroll (`scrollWidth <= innerWidth`), single-page on mobile/portrait tablet, double-page on desktop/landscape tablet, `<= 8` hydrated folios at 5,000 entries.
- Full bilingual (`bn`/`en`) synchronization across React shell, Staff Portal, and Turn.js interior.

---

## 16. Final Summary

### 16.1 Executive Summary
The Souvenir Book module is a deeply engineered, well-isolated commemorative publishing system spanning **~20,000+ lines of TypeScript/CSS/SQL**. Its strongest architectural achievements are: (1) strict separation from financial/registration tables, (2) hardened `souvenir_is_super_admin()` two-stage editorial isolation between Staff (`waiting_for_publication`) and Super Admin (`published`), (3) scalable lazy-hydrated Turn.js reader supporting 5,000+ memories without DOM bloat, and (4) offline-resilient IndexedDB drafts + idempotent retry submission. However, several real defects require attention before production scale: a broken Homepage CTA routing to `'notices'`, a Netlify/Vite `microphone=()` policy blocking voice recording, missing UI to upload documents, unassigned-overflow duplication in `buildLivePages`, a 200-row export cap & image-less PDF generator, and two subtle bugs in the `souvenir-api` Edge Function (`serviceKey` typo and unescaped `.or()`).

### 16.2 Complete Feature & Action Checklist (Summary Matrix)
- [x] **Public Reader**: 7-layer cover, Turn.js double/single adaptive mode, immersive overlay + `inert` lock, windowed lazy hydration, pinch/pan/swipe/keyboard zoom,Continue Reading (cloud + session), WebAudio/MP3 SFX, voice player, deep link `?read=`, Share copy, Index search modal, Demo fallback. *(Broken overflow duplication bug B-04; dynamic categories missing in Index B-07)*
- [x] **Contributor Pipeline**: Optional registered-mobile verification + autofill, scoped IndexedDB auto-save & restore, `SouvenirRichEditor`, WebP + EXIF strip + 400px thumb, MediaRecorder voice capture + mono WAV encoder, SHA-256 math CAPTCHA, idempotent submit + progress overlay, Tracking ID + Edit Token self-revision. *(Missing Document `<input>` B-03; Vite/Netlify mic block B-02; base64 inline editor images B-11)*
- [x] **Staff Portal (`/souvenir/staff*`)**: Isolated login + lockout, forced first-login password change, 9-tab workspace, 12-permission RBAC, optimistic `version_stamp` locking, activity ledger, notifications. *(Realtime auth flash B-08; sticky filter B-09; Edge Function `serviceKey`/`.or()` bugs B-05)*
- [x] **Super Admin Portal**: 17-section console (Simple/Advanced), Waiting Queue, Recycle Bin + Permanent Delete, Heritage Editorial Studio (25 templates, 7 themes, 10 chapters, Smart Auto Layout, drag-drop, story splitting, versioned publish/restore), Cover Designer + `souvenir-cover-assets`, Staff Provisioning & Permission Matrix, Media/Reader/Feature settings, Orphan Storage purge, CSV/XLS/jsPDF+QR exports. *(200-row export truncation & missing PDF photos B-06; stale realtime `section` B-10)*

### 16.3 File & Folder Inventory

| Category | Verified File Paths |
| :--- | :--- |
| **Entry & Routing** | `src/App.tsx`, `src/utils/navigation.ts`, `src/components/HomePage.tsx`, `src/components/Footer.tsx`, `src/components/Header.tsx`, `src/components/MobileBottomNav.tsx`, `src/components/AdminDashboard.tsx`, `src/types/index.ts`, `src/i18n/translations.ts` |
| **Public & Staff UI** | `src/components/SouvenirPage.tsx`, `src/components/souvenir/initSouvenirBook.ts`, `src/components/souvenir/souvenirBook.css`, `src/components/souvenir/souvenirDemoData.ts`, `src/components/souvenir/SouvenirSubmitAndTrack.tsx`, `src/components/souvenir/SouvenirRichEditor.tsx`, `src/components/souvenir/SouvenirStaffLogin.tsx`, `src/components/souvenir/SouvenirStaffPortal.tsx` |
| **Admin Studio & Portals** | `src/components/admin/souvenir/SouvenirManagementPortal.tsx`, `src/components/admin/souvenir/SouvenirLayoutManager.tsx`, `src/components/admin/souvenir/SouvenirStaffManagementPanel.tsx`, `src/components/admin/souvenir/SouvenirSubmissionModal.tsx`, `src/components/admin/souvenir/SouvenirTemplateThumbnail.tsx`, `src/components/admin/souvenir/souvenirExport.ts` |
| **Types, Utils & Services** | `src/types/souvenir.ts`, `src/services/souvenirService.ts`, `src/utils/souvenirMedia.ts`, `src/utils/souvenirDraftStore.ts`, `src/utils/souvenirEditorialEngine.ts`, `src/utils/souvenirReaderViewport.ts` |
| **Backend & Migrations** | `supabase/functions/souvenir-api/index.ts`, `supabase/migrations/20270508000000_souvenir_management_system.sql`, `20270508010000_souvenir_public_and_contributor_rpcs.sql`, `20270508020000_souvenir_storage_read_helper.sql`, `20270509000000_souvenir_staff_and_workflow.sql`, `20270509010000_souvenir_staff_admin_helpers.sql`, `20270509020000_souvenir_strict_super_admin_and_immutable_fk_fix.sql`, `20270509030000_souvenir_access_control_autofill_idempotency.sql`, `20270510000000_souvenir_editorial_heritage_studio.sql`, `20270511000000_souvenir_cover_management_and_bucket.sql`, `20270512000000_souvenir_reader_settings_and_progress.sql` |
| **Static Assets (`public/assets/souvenir/`)** | `vendor/jquery.min.js`, `vendor/turn.js`, `cover/desktop-bg.webp`, `cover/mobile-bg.webp`, `audio/cover-open.mp3`, `audio/page-flip.mp3`, `images/sample-01.jpg`..`sample-20.jpg` |
| **Configs & Tests** | `package.json`, `vite.config.ts`, `index.html`, `vercel.json`, `netlify.toml`, `playwright.config.ts`, `src/utils/souvenirSystem.test.ts`, `tests/e2e/souvenirReader.spec.ts` |

### 16.4 Prioritized Improvement Recommendations
1. **P0 — Immediate Fixes (Functional & Security)**:
   - Fix `HomePage.tsx` L810 button navigation (`'notices'` -> `'souvenir'`).
   - Fix `souvenir-api/index.ts` L1043 (`serviceKey` -> `serviceRoleKey`) and escape/validate `lowerLogin` at L1027.
   - Fix `initSouvenirBook.ts` `buildLivePages` so overflow calls measure strictly `unassigned` items (eliminating duplicates).
   - Enable `microphone=(self)` in `vite.config.ts` and `netlify.toml`.
   - Harden anonymous `storage.objects` `INSERT` via signed upload issuance or server-side verification, and remove hardcoded static CAPTCHA salt from public SQL migration.
2. **P1 — High-Impact UX & Completeness**:
   - Add `<input type="file">` for PDF/DOCX/DOC attachments in `SouvenirSubmitAndTrack.tsx`.
   - Paginate `adminListSubmissions` in `SouvenirManagementPortal.tsx` exports (>200 rows) and render photos + multi-page TOC in `generatePrintReadySouvenirPdf`.
   - Fix `SouvenirStaffPortal.tsx` Realtime background refresh (`silentRefresh`), reset sticky `assignedOnly`, and fix `SouvenirManagementPortal.tsx` stale `section` ref.
   - Populate Index filter & search categories dynamically from `activeCategoryMap` in `initSouvenirBook.ts`.
3. **P2 — Architecture & Performance Polish**:
   - Wire `onInlineImageInsert` in `SouvenirRichEditor` to upload WebP images to `souvenir-images` rather than embedding base64 into `contentHtml`.
   - Leverage `rpc_souvenir_public_toc` in `SouvenirPage.tsx` for progressive/on-demand folio hydration instead of fetching up to 6,000 full articles upfront.
   - Remove dead legacy `[data-sb-id="writer"]` HTML/JS and add `noindex` headers for `/souvenir/staff*` in `vercel.json`.
