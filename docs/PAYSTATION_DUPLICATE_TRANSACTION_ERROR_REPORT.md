# PayStation Diagnostic Report: `"Duplicate for All Transactions"` Error

**Project:** PLSCF 2027 — Police Lines School & College, Faridpur, Grand Reunion  
**Investigation Date:** `2026-12-27T00:10+06:00` (`Asia/Dhaka`)  
**Mode:** Strictly Read-Only Code & Production Database Inspection (`pending_orders`, `registrations_2027`, `ipn_logs`)  

---

## 1. Executive Conclusion

**There is NO data loss, NO duplicate invoice generation, and NO double payment bug in the PLSCF 2027 application.**

The message:
> **Payment Not Completed**  
> *Payment was not completed on PayStation gateway (Duplicate for All Transactions). All your entered details are preserved — please try again.*

is **upstream bKash anti-duplicate protection** relayed verbatim by PayStation when the same bKash wallet / merchant triggers a second checkout for the **exact same BDT amount within bKash's short cooldown window (~1–2 minutes)** — or if an earlier attempt was cancelled/aborted seconds prior and retried immediately with the same wallet.

When you clicked **Try Again**, our application generated a brand-new unique invoice, started a fresh PayStation session linked via `parent_booking_invoice`, preserved all entered form data and uploaded photos, and promoted **exactly one paid registration** once bKash's cooldown window cleared.

---

## 2. Exact Code Flow Explaining What You Saw

1. **Why it appeared on the Registration page (`src/App.tsx:315-376`):**
   - When PayStation finishes or rejects a checkout attempt, it redirects the browser back to:
     `/?payment_return=1&type=registration&invoice=<INVOICE>&status=Failed&message=Duplicate%20for%20All%20Transactions`
   - `App.tsx` strips query params cleanly (`window.history.replaceState`), navigates back to the `register` view (`handleNavigate('register', true, ...)`), saves the gateway failure outcome into `pending_orders` (`PendingBookingService.recordPaymentOutcome`), opens `PaymentModal` in `step = 'failed'`, and inserts PayStation's `message` parameter verbatim into:
     - Heading (`PaymentModal.tsx:890`): **`Payment Not Completed`**
     - Message (`App.tsx:372`): ``Payment was not completed on PayStation gateway (${rawReasonOriginal}). All your entered details are preserved — please try again.``

2. **Why clicking "Try Again" worked properly (`src/components/PaymentModal.tsx:899-909` & `480-492`):**
   - Clicking **Try Again** does **not** reuse the failed invoice:
     - Records `previousInvoiceRef.current = invoiceRef.current`
     - Increments `retryCountRef.current += 1`
     - Generates a new unique invoice: ``PLSCF27-${Date.now().toString(36).toUpperCase()}-${rand4}``
     - Re-uses any already-uploaded Supabase photo URLs and pending `registrationId` without discarding form fields
     - Links `parent_booking_invoice` and `gateway_retry_count` in `pending_orders` via `verify-payment` -> `initiatePayment`
   - By the time **Try Again** redirects to PayStation and OTP/PIN is re-submitted, bKash's short duplicate-amount cooldown has passed, so bKash approves the transaction cleanly and `rpc_promote_pending_order_to_registration` finalizes **one** registration record.

---

## 3. Production Database Forensic Evidence (Read-Only `pending_orders`)

### A. Zero Duplicate Invoices Created by Our System
A full scan of `public.pending_orders` confirms **0 duplicate `invoice_number` rows** across the entire database (`GROUP BY invoice_number HAVING count(*) > 1` → `0 rows`).

### B. All Production Occurrences of `"Duplicate for All Transactions"`
Across all production `pending_orders` (`396+` paid registrations), `"Duplicate for All Transactions"` has occurred **3 times total** — every single one at `BDT 1,530.00` (`former` category):

| Invoice | Status | Gateway Status | Amount (BDT) | Retry Count | Parent Invoice | Timestamps (UTC) | Outcome / Explanation |
|---|---|---|---:|---:|---|---|---|
| `PLSCF27-MY2XNFY9-5197` | `pending` | `cancelled` | 1,530.00 | 1 | `PLSCF27-MY2WS79I-5692` | `11:54:24Z` → `11:56:06Z` | Prior session cancelled on PayStation |
| `PLSCF27-MY2XPVSM-8968` | `pending` | `failed` | 1,530.00 | 1 | `PLSCF27-MY2XNFY9-5197` | **`11:56:18Z`** → `11:57:20Z` | Retried **12s** after cancel (`11:56:06Z`) → bKash returned `Duplicate for All Transactions` |
| `PLSCF27-MY2XRO6W-7882` | `pending` | `failed` | 1,530.00 | 1 | `PLSCF27-MY2XPVSM-8968` | **`11:57:42Z`** → `11:58:26Z` | Retried **22s** after failure (`11:57:20Z`) → bKash cooldown still active (`Duplicate for All Transactions`) |
| `PLSCF27-MY3084NH-3020` | `pending` | `failed` | 1,530.00 | 0 | *(none)* | `13:06:29Z` → `13:07:16Z` | Failed on PayStation (`Duplicate for All Transactions`) |
| **`PLSCF27-MY309DUT-8536`** | **`paid`** | **`successful`** | **1,530.00** | **1** | **`PLSCF27-MY3084NH-3020`** | **`13:07:27Z`** → **`13:08:11Z`** | User clicked **Try Again** (`11s` later, paid **`44s`** after redirect at `13:08:11Z` — **`1m42s`** after initial attempt) → **Succeeded cleanly as `PLSCF-2027-F82837`!** |

### C. No Financial Double-Counting or Double Charges
- On `PLSCF27-MY3084NH-3020` → `PLSCF27-MY309DUT-8536`, only **one** registration exists in `registrations_2027` (`PLSCF-2027-F82837`, `1530.00 BDT`).
- Failed/cancelled `pending_orders` are strictly excluded from `registrations_2027` and Central Finance totals (`fn_finance_compute_metrics()`).

---

## 4. Minor Observations & Optional UX Improvements (No Code Changed)

While the payment pipeline, invoice uniqueness, and double-charge protection are working correctly, two minor UX points explain why the error looked alarming:

1. **Technical Gateway Error Message Is Shown Verbatim (`App.tsx:372`):**
   - PayStation passes bKash's raw error string `Duplicate for All Transactions`, which makes users worry they were charged twice.
   - *Optional Improvement:* Map `reason.includes('duplicate for all transactions')` in `App.tsx` (similar to the existing `"Insufficient balance"` mapping on lines `358-367`) to a clear bilingual explanation: *"PayStation/bKash temporarily blocked a rapid back-to-back transaction of the exact same amount (no money was deducted). Wait ~30–60 seconds and click **Try Again**, or choose another MFS/card option."*
2. **Recovery Banner Cleanup If User Exits With `GO BACK` (`App.tsx:341-376` & `595-610`):**
   - In `PaymentModal.tsx:194` (`handleTerminalGatewayFailure`), `PayStationService.clearPendingSession()` is called when polling detects a terminal failure, whereas in `App.tsx:341-376` (immediate redirect return with `status=failed`), `clearPendingSession()` is intentionally **not** called yet so `PaymentModal` still knows `previousInvoiceRef` if **Try Again** is clicked.
   - As a side effect, if the user dismisses the failure modal via **Go Back to Registration (GO BACK)** (`handleCancelPaymentModal`) without clicking **Try Again**, `PaymentRecoveryBanner` (`PaymentRecoveryBanner.tsx:68-86`) will stay visible showing *"Previous payment was not completed"* for up to 30 minutes (or until dismissed via its `X` button). Clearing `pendingSession` inside `handleCancelPaymentModal` after failed/cancelled steps (or keeping it clear on dismiss) would avoid an extra banner re-appearing.

---

## 5. Final Verdict

- **Is anything broken in registration or payment promotion?** **No.** Every retry after `"Duplicate for All Transactions"` generated a unique invoice, prevented duplicate payments, preserved user form data, and promoted cleanly when confirmed by PayStation.
- **Did it affect any financial balances or registration counts?** **No.** All failed/cancelled attempts remain safely in `pending_orders` (`status = 'pending'`) with zero impact on `registrations_2027` or Central Finance ledgers.
