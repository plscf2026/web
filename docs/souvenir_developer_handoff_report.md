# PLSCF Grand Reunion — Souvenir Book System Technical Handoff Report

**Institution:** Police Lines School & College, Faridpur (65 Years Grand Reunion, 1962–2027)  
**Production URL:** `https://www.plscf65.online/souvenir`  
**Current Live Commit:** `6951415` (`main`)  
**Default Language:** Bangla (`bn`), synchronized toggle with English (`en`)

---

## 1. Executive Overview & Architecture

The Souvenir Book is a **single-source, database-driven, bilingual 3D interactive flipbook** with full submission, moderation, editorial layout, staff workflow, cover management, and Super Admin governance built into the React + Vite + TypeScript + Supabase application.

> [!IMPORTANT]
> **Current Live Behavior (Post-`6951415`):**
> - The separate standalone inline archive (`<SouvenirMagazineReader />` / `#souvenir-magazine-archive`) is **no longer rendered below the book** on `/souvenir`.
> - When **closed**, visitors see only the site header, Souvenir portal navigation bar, the hardcover 3D book cover (with controls), and the site footer.
> - When **opened**, **all** published memories, sample memories, photos, chapters, index/search, filters, and navigation live strictly **inside the animated 3D flipbook**.
> - `src/components/souvenir/SouvenirMagazineReader.tsx` remains on disk unused for archival reference and is not imported by `SouvenirPage.tsx`.

```mermaid
flowchart TD
    A["/souvenir (Public Route)"] --> B["SouvenirPage.tsx (Shell & Section Router)"]
    B --> C["Closed 3D Book Cover"]
    C -->|"বই খুলুন / Brass Clasp / Read Souvenir"| D["initSouvenirBook.ts -> openCover('reader')"]
    C -->|"২০টি নমুনা স্মৃতি দেখুন"| E["initSouvenirBook.ts -> openCover('sample')"]
    C -->|"স্মৃতি লিখুন / Submit Souvenir"| F["SouvenirSubmitAndTrack.tsx (Submit Mode)"]
    B -->|"অবস্থা ও সম্পাদনা / Track & Edit"| G["SouvenirSubmitAndTrack.tsx (Track Mode)"]
    D --> H["Clasp Unlock + Cover Swing-Open + Sound"]
    E --> H
    H --> I["Turn.js 3D Flipbook (Double Desktop / Single Mobile)"]
    I --> J["In-Book Controls: Index, Search, Filter, Zoom, Sound, Close"]
    B -->|"/souvenir/staff-login"| K["SouvenirStaffLogin.tsx"]
    K -->|"/souvenir/staff"| L["SouvenirStaffPortal.tsx (Two-Stage Staff Workflow)"]
    M["AdminDashboard -> souvenirManagement"] --> N["SouvenirManagementPortal.tsx (Super Admin Only)"]
```

---

## 2. Complete File & Module Map

### Frontend Components
| File | Responsibility |
| --- | --- |
| [SouvenirPage.tsx](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/SouvenirPage.tsx) | Main `/souvenir` controller: routes `public`, `staff-login`, and `staff`; renders portal nav tabs, book cover DOM, flipbook interior DOM, entry & index dialogs, audio elements, and mounts `initSouvenirBook()`. |
| [initSouvenirBook.ts](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/souvenir/initSouvenirBook.ts) | Imperative 3D flipbook engine controller (~3,870 lines): Turn.js loader & lifecycle, cover/clasp animation, audio/Web Audio synthesis, image containment gallery, smart pagination + long-entry splitting, lazy folio hydration, in-book search/index/filters, zoom/pan/pinch/swipe, keyboard shortcuts, and reader progress. |
| [souvenirBook.css](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/souvenir/souvenirBook.css) | All CSS strictly scoped under `.souvenir-book-shell` (no global `html`/`body`/`:root` leaks). Handles hardcover 7-layer cover, spine, brass clasp, keyframes (`sbClaspUnlock`, `sbCoverSwingOpen`), parchment styling, editorial templates, image containment, and responsive breakpoints. |
| [souvenirDemoData.ts](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/souvenir/souvenirDemoData.ts) | Contains `BOOK_DEMO` (6 chapters, 20 bilingual sample memories, sample photo paths) used when `isSample` is true or `show_sample_demo_when_empty` is enabled and no live memories are published yet. |
| [SouvenirSubmitAndTrack.tsx](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/souvenir/SouvenirSubmitAndTrack.tsx) | Public contribution submission form (rich text, photos, voice recording, contributor verification) + Tracking ID status lookup & contributor edit flow. |
| [SouvenirRichEditor.tsx](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/souvenir/SouvenirRichEditor.tsx) | Rich text editor for souvenir stories (inline image insertion previously removed in `6a95105`). |
| [SouvenirStaffLogin.tsx](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/souvenir/SouvenirStaffLogin.tsx) | Dedicated login page at `/souvenir/staff-login`. |
| [SouvenirStaffPortal.tsx](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/souvenir/SouvenirStaffPortal.tsx) | Two-stage staff editorial portal at `/souvenir/staff` (no `localStorage` persistence). |
| [SouvenirManagementPortal.tsx](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/admin/souvenir/SouvenirManagementPortal.tsx) | Super Admin-only management console (17 tabs inside Admin Dashboard). |
| [SouvenirLayoutManager.tsx](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/admin/souvenir/SouvenirLayoutManager.tsx) | Editorial chapter/page/assignment/theme/template builder and Smart Auto Layout studio. |
| [SouvenirStaffManagementPanel.tsx](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/admin/souvenir/SouvenirStaffManagementPanel.tsx) | Super Admin management of souvenir staff accounts, permissions, and assignments. |
| [SouvenirSubmissionModal.tsx](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/admin/souvenir/SouvenirSubmissionModal.tsx) | Moderation & inspection modal for individual submissions. |
| [SouvenirTemplateThumbnail.tsx](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/admin/souvenir/SouvenirTemplateThumbnail.tsx) | Visual template preview thumbnails for the layout manager. |
| [souvenirExport.ts](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/admin/souvenir/souvenirExport.ts) | Exports (PDF book, CSV, Excel, batch/category/storage reports) with formula-injection neutralization and Dhaka timezone formatting. |
| [SouvenirMagazineReader.tsx](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/souvenir/SouvenirMagazineReader.tsx) | **Unused legacy component** left on disk (unmounted from `/souvenir` in commit `6951415`). |

### Services, Types, Utilities & Tests
- **Service:** [souvenirService.ts](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/services/souvenirService.ts)
- **Types & Defaults:** [souvenir.ts](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/types/souvenir.ts)
- **Utilities:**
  - [souvenirDraftStore.ts](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/utils/souvenirDraftStore.ts) (IndexedDB scoped draft persistence)
  - [souvenirEditorialEngine.ts](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/utils/souvenirEditorialEngine.ts) (20+ editorial templates, Heritage Palette, Smart Auto Layout engine, safe text slicing)
  - [souvenirMedia.ts](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/utils/souvenirMedia.ts) (`sanitizeSouvenirHtml` via DOMPurify, `resolvePlayableAudioUrl`, media compression/validation)
  - [souvenirReaderViewport.ts](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/utils/souvenirReaderViewport.ts) (Responsive viewport solver, zoom clamping, lazy hydration window math)
- **Test Suite:** [souvenirSystem.test.ts](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/utils/souvenirSystem.test.ts) (25 automated tests, all passing)

### Static Runtime Assets (`public/assets/souvenir/`)
- `public/assets/souvenir/audio/cover-open.mp3` — Hardcover opening sound effect
- `public/assets/souvenir/audio/page-flip.mp3` — Page-turn sound effect
- `public/assets/souvenir/vendor/turn.js` — Turn.js 3D flipbook engine (preloaded via `ensureTurnJs()`)
- Cover artwork defaults: `/assets/souvenir/cover/desktop-bg.webp`, `/assets/souvenir/cover/mobile-bg.webp`, `/assets/school_logo.png` (overridable via `bookConfig` in `souvenir_settings`)

---

## 3. Routes & Deep Links

Handled via [navigation.ts](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/utils/navigation.ts) and `detectSouvenirLocationState()` in [SouvenirPage.tsx](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/SouvenirPage.tsx#L42):

| URL / Query | Behavior |
| --- | --- |
| `/souvenir` | Public Souvenir Book cover & 3D flipbook reader (`section: 'read'`). |
| `/souvenir/write-your-memories` | Opens dedicated shareable contribution form (`section: 'submit'`). |
| `/souvenir?tab=submit` / `?tab=track` | Opens Submit or Track & Edit section directly. |
| `/souvenir?read=SUV-2027-XXXXXX` | Deep link: switches to `read` and calls `controller.openEntryByTrackingId(readId)` to open that exact memory inside the book. |
| `/souvenir/staff-login` | Dedicated Souvenir Staff authentication portal. |
| `/souvenir/staff` | Authenticated Souvenir Staff editorial portal (redirects to login if unauthorized). |
| `/admin?tab=souvenirManagement` | Super Admin-only Souvenir Management Portal (`isSuperAdmin`). |

---

## 4. Complete Button & Interactive Control Reference

### A. Top Souvenir Portal Navigation Bar (Always Visible on `/souvenir`)
| Label (BN / EN) | Selector | Action |
| --- | --- | --- |
| স্মরণিকা জমা দিন / Submit Souvenir | `[data-nav-write-memories="true"]` | Calls `navigatePublicSection('submit')` → shows `SouvenirSubmitAndTrack` in submit mode. |
| স্মরণিকা পড়ুন / Read Souvenir | `[data-nav-read-souvenir="true"]` | Calls `navigatePublicSection('read')` + `controllerRef.current?.openReader()` → animates & opens the 3D flipbook. |
| অবস্থা ও সম্পাদনা / Track & Edit | `[data-nav-track-souvenir="true"]` | Calls `navigatePublicSection('track')` → opens Tracking ID status lookup & edit form. |
| Staff Login | button in `.souvenir-section-tabs` | Navigates to `/souvenir/staff-login`. |

### B. Closed Hardcover Book Cover (`[data-sb-id="cover"]`)
| Element | Selector | Action |
| --- | --- | --- |
| বই খুলুন / Open the Book | `[data-open="reader"]` | Calls `openCover('reader')`: unlatches brass clasp, swings cover open in 3D, plays `cover-open.mp3`, opens Turn.js flipbook with published entries (or sample fallback if empty & flag enabled). |
| স্মৃতি লিখুন / Write a Memory | `[data-open="writer"]` | Calls `onRequestSubmitMode()` → navigates to the Submit Souvenir section. |
| ২০টি নমুনা স্মৃতি দেখুন / View 20 Sample Memories | `[data-open="sample"]` | Calls `openCover('sample')`: plays cover animation + sound, opens the 3D flipbook directly in sample mode with all 20 demo memories paginated inside. |
| Right-Edge Brass Clasp | `.clasp.cover-brass-clasp[data-open="reader"]` | Same as **বই খুলুন** — unlatches and opens the 3D flipbook. |
| Entry Counter | `[data-sb-id="cover-entry-count"]` | Live count of published memories (`publishedCount`). |

### C. Open Flipbook Toolbar (`[data-sb-id="interior"]`)
| Control | Selector | Action |
| --- | --- | --- |
| Close `X` (Top-Right Floating) | `[data-sb-id="immersive-close-x"]` | Closes immersive reader overlay and returns to the cover. |
| ← Cover | `[data-sb-id="close-book"]` | Closes the book and returns to the cover (`closeReaderOverlay()`). |
| Read the book | `[data-sb-id="reader-tab"]` | Switches interior view to the 3D flipbook reader. |
| Write a memory | `[data-sb-id="writer-tab"]` | Switches to the submit workflow. |
| Controls Toggle (Mobile minimal mode) | `[data-sb-id="reader-controls-toggle"]` | Expands/collapses secondary toolbar (`[data-sb-id="toolbar-secondary-tools"]`). |
| Zoom Out / In / Reset | `[data-sb-id="zoom-out"]`, `zoom-in`, `zoom-reset` | Adjusts zoom scale (clamped safely via `souvenirReaderViewport.ts`), updates `[data-sb-id="zoom-readout"]`. |
| Fullscreen | `[data-sb-id="fullscreen-btn"]` | Calls `root.requestFullscreen()` / `document.exitFullscreen()`. |
| Sound Toggle | `[data-sb-id="sound"]` | Toggles `sound` boolean (default `true`), updates `aria-pressed` & label, plays subtle `settle` sound when turned on, calls `stopPaperSounds()` when muted. |

### D. Reader Stage & Footer Navigation
| Control | Selector | Action |
| --- | --- | --- |
| Continue Reading Banner | `[data-sb-id="continue-reading-banner"]` | Shown when `continue_reading_enabled` is true and saved progress exists; **Resume** (`continue-reading-resume`) jumps to saved folio, **Restart** (`continue-reading-restart`) goes to folio 1. |
| Index / সূচিপত্র | `[data-sb-id="index-button"]` | Opens `[data-sb-id="sample-index-dialog"]` in-book searchable & filterable index modal. |
| Jump to Chapter | `[data-sb-id="jump-to-chapter"]` | Chapter `<select>` jumping directly to the first folio of the selected chapter. |
| Jump to Page | `[data-sb-id="jump-to-page"]` | Page `<select>` / numeric jump directly to any folio. |
| Previous / Next | `[data-sb-id="previous"]`, `[data-sb-id="next"]` | Turns book page backward/forward via Turn.js with 3D curl animation and `page-flip.mp3`. |
| Folio Output | `[data-sb-id="folio"]` | Live ARIA readout of current folio / total pages (e.g., Roman / Bangla / English numerals). |
| Photo Inside Any Card | `button.card-photo-button` | Opens `[data-sb-id="entry-dialog"]` enlarged reader view focused on that exact photo. |
| Multi-Photo Tabs | `.image-tabs button` | Switches previewed photo inside multi-photo memory cards. |
| Pointer / Touch Gestures | `[data-sb-id="reader-stage"]` | Corner drag-to-turn physics, pinch-to-zoom, pan when zoomed, double-tap zoom, swipe left/right navigation (when `swipe_navigation` enabled). |

### E. In-Book Index / Search / Filter Dialog (`[data-sb-id="sample-index-dialog"]`)
| Control | Selector | Action |
| --- | --- | --- |
| Jump to Folio 1 | `[data-sb-id="index-jump-folio1"]` | Jumps immediately to folio 1 and closes dialog. |
| Search Input & Clear | `[data-sb-id="index-search"]`, `index-search-clear` | Normalizes Bangla/English digits (`০-৯` ↔ `0-9`), searches title, author, body, role, batch, class, and category with `<mark class="index-highlight">` highlighting. |
| Role Filter Pills | `[data-sb-id="index-role-pills"]` | Filters by All / Former Students / Current Students / Teachers. |
| Category Filter | `[data-sb-id="index-category-select"]` | Filters by dynamic category list. |
| Period / Batch Filter | `[data-sb-id="index-period-select"]` | Filters by graduation batch / class year. |
| Sort Select | `[data-sb-id="index-sort-select"]` | Changes result ordering. |
| Voice Only Toggle | `[data-sb-id="index-voice-toggle"]` | Shows only entries with attached voice recordings. |
| Reset Filters | `[data-sb-id="index-reset-filters"]`, `index-empty-reset` | Clears all active filters and search query. |
| Index Entry Row | `[data-sb-id="sample-index-list"] button` | Closes dialog and turns the flipbook directly to that entry's folio. |

### F. Entry Detail Dialog (`[data-sb-id="entry-dialog"]`)
- Triggered when clicking a photo (`card-photo-button`) to inspect the enlarged photo (`dialog-image`), multi-photo switcher, complete unclipped story, metadata, featured pill, voice player (resolved via `resolvePlayableAudioUrl()`), and shareable deep-link (`?read=SUV-2027-XXXXXX`). Clicking the backdrop or close button dismisses it.

### G. Super Admin Portal Tabs (`SouvenirManagementPortal.tsx` — 17 Tabs)
1. **Dashboard** (`dashboard`) — Live submission & staff stats
2. **Waiting Queue** (`waiting_queue`) — Approved items queued for bulk publication
3. **New Pending** (`pending`) — Freshly submitted contributions
4. **All Submissions** (`all`) — Full searchable/filterable list
5. **Approved** (`approved`)
6. **Published** (`published`)
7. **Rejected** (`rejected`)
8. **Corrections** (`correction`) — Items flagged for contributor edits
9. **Recycle Bin** (`recycle_bin`) — Soft-deleted items with restore / permanent delete (+ storage cleanup)
10. **Page & Layout** (`layout`) — Chapters, pages, templates, themes, drag/move assignments, Smart Auto Layout, edition publish & version restore
11. **Preview** (`preview`) — Admin preview before publishing
12. **Souvenir Staff** (`staff_management`) — Create/manage staff accounts, permissions, and assignments
13. **Staff Activity** (`staff_activity`) — Staff audit/activity log
14. **Storage** (`storage`) — Bucket breakdown, compression savings, orphan scanner/cleanup
15. **Reports & Export** (`reports`) — 6 exports: `pdf_book`, `all_csv`, `excel`, `batch_report`, `category_report`, `storage_csv`
16. **Settings** (`settings`) — Feature flags, reader settings, media policy, cover draft/publish assets
17. **Audit History** (`audit`) — Full immutable action history

---

## 5. Animations, Turn.js Engine & Sound System

- **Preload:** On mount of `/souvenir`, `SouvenirPage.tsx` calls `void ensureTurnJs().catch(() => undefined)` so `/assets/souvenir/vendor/turn.js` is cached before the user clicks **বই খুলুন**.
- **Cover Opening Sequence (`openCover()` in `initSouvenirBook.ts`):**
  1. Adds `.is-opening` to `[data-sb-id="cover"]`.
  2. CSS plays `sbClaspUnlock` (`330ms`) sliding the right-edge brass clasp open.
  3. CSS plays `sbCoverSwingOpen` (`620ms` after `210ms` delay) rotating the cover `perspective(1350px) rotateY(-84deg)`.
  4. Simultaneously triggers `playBookRecording(coverOpenAudio, { offset: 0.62, rate: 1.2, fallback: 'cover' })`.
  5. Skips delay if `prefers-reduced-motion: reduce` or `readerSettings.page_turn_animation === false`.
- **Page Turning (`engine.turn(...)`):**
  - Double-page spread on desktop/landscape tablet; single-page on mobile/portrait tablet.
  - Turn duration: `620ms` (or `1ms` when reduced motion / animation disabled), `gradients: true`, `elevation: 64`, `turnCorners: 'bl,br'`.
  - Every `turning` event plays `pageFlipAudio` (`page-flip.mp3`, `rate: 1.16` / `1.35`).
- **Stereo Web Audio Fallback (`playPaperSound`):**
  - If an MP3 recording fails to play (e.g., offline or blocked), synthesizes realistic paper-rustle grains (`PAPER_SOUNDS`: `cover`, `flip`, `quick`, `settle`) through `AudioContext` + `StereoPannerNode` panning in the direction of the page turn.
  - Automatically unlocked on first user gesture and cancelled cleanly via `stopPaperSounds()` on mute or unmount.

---

## 6. Image Containment & Smart Pagination (Fixed in `6951415`)

### Image Containment Guarantee
- **Previous root cause:** Commit `7417fe0` removed `<button class="card-photo-button">` while `.card-photo` still had `position: absolute; inset: 0;`, causing images to escape `.card-gallery` and cover the entire page.
- **Current implementation:**
  - Every card photo sits inside `<button type="button" class="card-photo-button">` (`position: relative; aspect-ratio: 4/3; overflow: hidden; display: flex; align-items: center; justify-content: center;`).
  - `.card-photo` uses `position: static; width: 100%; height: 100%; max-width: 100%; max-height: 100%; object-fit: contain; object-position: center;` — supporting **portrait, landscape, and square** images without cropping or escaping.
  - Template photography rules (`.tpl-page-full_page_photography`, `.tpl-page-photo_showcase`, `.tpl-frame-then/.tpl-frame-now .tpl-tn-img`) also use `object-fit: contain`.
  - `.memory-card`, `.card-gallery`, and `.card-info` enforce `min-width: 0; overflow: hidden;` with `overflow-wrap: anywhere; word-break: break-word;` on text.
  - `.folio-page.even .page-inner` adds extra right padding and `.odd .page-inner` adds extra left padding to keep content strictly clear of the center spine shadow.

### Smart Pagination & Reflow
- **`splitLongEntryToFit()`:** Binary-searches word boundaries on any single entry taller than the available page height, splitting it into Part `1..N` (`পর্ব X / Y (চলবে →)` / `Part X of Y (Continued →)`). Photos appear on **Part 1 only** so continuation pages stay spacious and zero text is ever truncated.
- **`measurePages(type, width, height, sourceEntries, heading)`:** Measures each entry against the actual rendered hidden `[data-sb-id="page-measurer"]` container sized to the current viewport (`innerWidth × height`).
- **`buildSamplePages(innerWidth, height)`:** Paginates all 20 demo memories dynamically per screen size (no more hardcoded 5-row fixed grid).
- **`buildLivePages(innerWidth, height)`:** Renders Opening Foreword spread → Published editorial pages (preserving Super Admin chapters/templates/themes/assignments) → Smart-paginated unassigned entries → Fallback index + memories if no custom pages exist.
- **Lazy Hydration:** When `pages.length > 36`, only folios within radius `3` of the visible folio are hydrated in the DOM; far-away folios (`distance > 12` when `pages.length > 40`) dehydrate back to lightweight skeletons to protect mobile memory.
- **Automatic Reflow:** Both `ResizeObserver` (on `reader-stage`) and `document.fonts?.ready` trigger `rebuildFixedPageLayout()` automatically when dimensions or web fonts settle.

---

## 7. Configuration & Default Settings ([souvenir.ts](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/types/souvenir.ts))

### `DEFAULT_SOUVENIR_FEATURE_FLAGS`
| Flag | Default | Purpose |
| --- | --- | --- |
| `souvenir_enabled` | `true` | Master toggle for the Souvenir module. |
| `public_submissions_enabled` | `true` | Allows public contributions via Submit form. |
| `public_reading_enabled` | `true` | Allows public reading of the book. |
| `contributor_editing_enabled` | `true` | Allows contributors to edit via Track & Edit. |
| `show_sample_demo_when_empty` | `true` | Shows 20 demo memories if 0 live memories are published. |
| `require_captcha_challenge` | `false` | Disabled via migration `20270522000000_souvenir_disable_captcha_challenge.sql`. |
| `require_registered_mobile` | `false` | Optional gate requiring registered event mobile number. |
| `default_page_number` | `2` | Default starting page. |

### `DEFAULT_SOUVENIR_READER_SETTINGS`
| Setting | Default | Purpose |
| --- | --- | --- |
| `immersive_mobile_reader` | `true` | Opens full-screen reader overlay on mobile/tablet and makes background inert. |
| `mobile_single_page_mode` | `true` | Uses single-page layout on mobile screens. |
| `adaptive_tablet_layout` | `true` | Portrait tablet = single page; landscape tablet = double page. |
| `desktop_double_page_mode` | `true` | Two-page spread on desktop/laptop. |
| `page_turn_animation` | `true` | Enables Turn.js flip & cover swing animations. |
| `swipe_navigation` | `true` | Enables touch swipe left/right page turning. |
| `zoom_controls` | `true` | Shows zoom in/out/reset controls. |
| `minimal_reading_controls` | `true` | Collapses secondary toolbar behind toggle on narrow viewports. |
| `continue_reading_enabled` | `true` | Persists & offers Resume/Restart reading progress banner. |

### `DEFAULT_SOUVENIR_MEDIA_POLICY`
- `image_max_dimension`: `1920` px | `image_webp_quality`: `82` | `thumbnail_dimension`: `400` px
- `max_image_size_mb`: `15` MB | `max_supporting_images`: `5`
- `audio_speech_bitrate_kbps`: `64` | `audio_general_bitrate_kbps`: `128`
- `max_audio_duration_seconds`: `180` sec | `max_audio_size_mb`: `25` MB
- `max_document_size_mb`: `20` MB | `storage_budget_mb`: `400` MB
- `retain_print_quality_originals`: `false` | `retain_raw_originals`: `false`

---

## 8. Supabase Backend Reference

### Tables
`souvenir_submissions`, `souvenir_attachments`, `souvenir_revisions`, `souvenir_categories`, `souvenir_editions`, `souvenir_chapters`, `souvenir_pages`, `souvenir_page_items`, `souvenir_publication_versions`, `souvenir_layout_revisions`, `souvenir_settings`, `souvenir_audit_logs`, `souvenir_processing_jobs`

### Storage Buckets (6)
- `souvenir-images` — Compressed submission photographs
- `souvenir-thumbnails` — Generated `400px` thumbnails
- `souvenir-audio` — Voice recordings (resolved via signed URL + playable blob)
- `souvenir-documents` — Supporting documents
- `souvenir-cover-assets` — Public draft/published cover artwork & logo assets
- `souvenir-exports` — Generated export packages

### Key RPCs
- **Public & Contributor:** `rpc_souvenir_get_public_config`, `rpc_souvenir_refresh_captcha`, `rpc_souvenir_lookup_eligible_registration`, `rpc_souvenir_public_catalog`, `rpc_souvenir_public_toc`, `rpc_souvenir_submit_contribution`, `rpc_souvenir_track_status`, `rpc_souvenir_verify_edit_access`, `rpc_souvenir_contributor_update`, `rpc_souvenir_get_reading_progress`, `rpc_souvenir_save_reading_progress`, `rpc_souvenir_list_notifications`, `rpc_souvenir_mark_notifications_read`
- **Staff Portal:** `rpc_souvenir_staff_my_profile`, `rpc_souvenir_staff_dashboard_stats`, `rpc_souvenir_staff_list_submissions`, `rpc_souvenir_staff_get_submission`
- **Super Admin Only:** `rpc_souvenir_admin_dashboard_stats`, `rpc_souvenir_admin_list_submissions`, `rpc_souvenir_admin_moderate_publish`, `rpc_souvenir_admin_apply_editorial_plan`, `rpc_souvenir_admin_restore_layout_revision`, `rpc_souvenir_admin_move_item`, `rpc_souvenir_admin_publish_edition`, `rpc_souvenir_admin_restore_version`, `rpc_souvenir_admin_staff_directory`, `rpc_souvenir_admin_update_staff_permissions`, `rpc_souvenir_admin_waiting_queue`, `rpc_souvenir_admin_bulk_publish_waiting`, `rpc_souvenir_admin_assign_staff`, `rpc_souvenir_admin_staff_activity`, `rpc_souvenir_admin_permanent_delete`

### SQL Migrations (`supabase/migrations/`)
1. `20270508000000_souvenir_management_system.sql`
2. `20270508010000_souvenir_public_and_contributor_rpcs.sql`
3. `20270508020000_souvenir_storage_read_helper.sql`
4. `20270509000000_souvenir_staff_and_workflow.sql`
5. `20270509010000_souvenir_staff_admin_helpers.sql`
6. `20270509020000_souvenir_strict_super_admin_and_immutable_fk_fix.sql`
7. `20270509030000_souvenir_access_control_autofill_idempotency.sql`
8. `20270510000000_souvenir_editorial_heritage_studio.sql`
9. `20270511000000_souvenir_cover_management_and_bucket.sql`
10. `20270512000000_souvenir_reader_settings_and_progress.sql`
11. `20270522000000_souvenir_disable_captcha_challenge.sql`

---

## 9. Security, Privacy & Testing Notes

- **XSS Protection:** All rich HTML passes through DOMPurify (`sanitizeSouvenirHtml`).
- **Upload Security:** Magic-byte validation rejects spoofed executables across JPEG, PNG, WebP, PDF, DOCX, and WAV.
- **Export Security:** CSV exports neutralize formula injection (`=`, `+`, `-`, `@`).
- **RBAC Isolation:** `souvenirManagement` tab is strictly restricted to `super_admin`. Staff portal enforces two-stage authorization with zero permanent `localStorage` submission arrays.
- **Current Live DB Snapshot (as of last read-only check):** `souvenir_submissions`: `0` rows (public book currently falls back cleanly to the `20` sample memories when `show_sample_demo_when_empty = true`).
- **Automated Test Command:**
  ```bash
  npx tsx --test src/utils/souvenirSystem.test.ts
  ```
  All **25 / 25** tests currently pass, `tsc --noEmit` is clean, and `vite build` succeeds cleanly.

---

## 10. Quick Developer Maintenance & Rollback Reference

- **Relevant recent commits:**
  - `6951415` — Removed duplicate `#souvenir-magazine-archive`, restored `card-photo-button` & `object-fit: contain` containment, added `splitLongEntryToFit` & dynamic sample pagination.
  - `13be51b` — Restored 3D cover opening animation, Turn.js page flips, and audio effects (`openReader()` + `ensureTurnJs()`).
  - `7417fe0` — Original magazine reader refactor (superseded by `13be51b` + `6951415`).
- **Rollback command if ever needed:** `git revert 6951415 && git push origin main`
- **Important gotcha for developers:** Never append `<img class="card-photo">` directly without a `position: relative; overflow: hidden;` frame, and never add a hardcoded `repeat(5, minmax(0, 1fr))` grid on `.sample-page .page-content` — let `measurePages()` / `splitLongEntryToFit()` control pagination dynamically per viewport.
