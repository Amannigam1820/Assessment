const PlatformTransaction = require("../models/PlatformTransaction");
const BankSettlement = require("../models/BankSettlement");

// Floating-point tolerance for amount comparison (handles rounding issues like 100 vs 99.99)
const AMOUNT_TOLERANCE = 0.01;

/**
 * Returns true when two amounts differ by more than the tolerance threshold.
 */
const hasAmountMismatch = (a, b) => Math.abs(a - b) > AMOUNT_TOLERANCE;

/**
 * Extracts "YYYY-MM" from a Date object for month-level comparison.
 */
const yearMonth = (date) => {
  const d = new Date(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};

/**
 * GET /reconcile
 *
 * Reconciliation logic (O(n) via hashmaps):
 *
 * Step 1 – Build a lookup map of platform transactions keyed by txnId.
 * Step 2 – Group bank settlements by txnId to detect duplicates.
 * Step 3 – Iterate platform transactions to find:
 *           • Missing in bank (no bank entry for a SUCCESS txn)
 *           • Amount mismatch (amounts differ beyond tolerance)
 *           • Delayed settlement (transaction month ≠ settlement month)
 * Step 4 – Iterate bank settlement groups to find:
 *           • Missing in platform (bank entry with no matching platform txn)
 *           • Duplicates (more than one settlement for the same txnId)
 *           • Invalid refunds (REFUND type with no matching platform txn)
 */
const reconcile = async (req, res) => {
  try {
    const [platformTransactions, bankSettlements] = await Promise.all([
      PlatformTransaction.find(),
      BankSettlement.find(),
    ]);

    // ── Step 1: Hash platform transactions by txnId ──────────────────────────
    const platformMap = new Map();
    for (const txn of platformTransactions) {
      platformMap.set(txn.txnId, txn);
    }

    // ── Step 2: Group bank settlements by txnId ──────────────────────────────
    // Each key maps to an array (duplicates will have length > 1)
    const bankMap = new Map();
    for (const settlement of bankSettlements) {
      if (!bankMap.has(settlement.txnId)) {
        bankMap.set(settlement.txnId, []);
      }
      bankMap.get(settlement.txnId).push(settlement);
    }

    // ── Result buckets ───────────────────────────────────────────────────────
    const missingInBank = [];       // Platform SUCCESS txn with no bank entry
    const missingInPlatform = [];   // Bank entry with no platform txn
    const amountMismatches = [];    // Amount difference beyond tolerance
    const duplicates = [];          // txnId appears more than once in bank
    const delayedSettlements = [];  // Transaction month ≠ settlement month
    const invalidRefunds = [];      // REFUND entry with no platform origin
    const roundingGaps = [];        // Month-end totals differ even though no individual row exceeds tolerance

    // ── Step 3: Walk platform transactions ───────────────────────────────────
    for (const [txnId, txn] of platformMap) {
      // Only reconcile successful transactions; FAILED ones are expected to not settle
      if (txn.status !== "SUCCESS") continue;

      const bankEntries = bankMap.get(txnId);

      if (!bankEntries || bankEntries.length === 0) {
        // No bank entry found for this successful platform transaction
        missingInBank.push({
          txnId,
          platformAmount: txn.amount,
          platformDate: txn.date,
          platformStatus: txn.status,
        });
        continue;
      }

      // Use the first entry for amount / delay checks (duplicates handled separately)
      const primaryEntry = bankEntries[0];

      // Check amount mismatch
      if (hasAmountMismatch(txn.amount, primaryEntry.amount)) {
        amountMismatches.push({
          txnId,
          platformAmount: txn.amount,
          bankAmount: primaryEntry.amount,
          difference: parseFloat((txn.amount - primaryEntry.amount).toFixed(4)),
          platformDate: txn.date,
          settlementDate: primaryEntry.settlementDate,
        });
      }

      // Check delayed settlement: compare year-month of transaction vs settlement
      const txnMonth = yearMonth(txn.date);
      const settlementMonth = yearMonth(primaryEntry.settlementDate);
      if (txnMonth !== settlementMonth) {
        delayedSettlements.push({
          txnId,
          platformAmount: txn.amount,
          transactionDate: txn.date,
          settlementDate: primaryEntry.settlementDate,
          transactionMonth: txnMonth,
          settlementMonth: settlementMonth,
        });
      }
    }

    // ── Step 4: Walk bank settlement groups ──────────────────────────────────
    for (const [txnId, entries] of bankMap) {
      const platformTxn = platformMap.get(txnId);

      // Detect duplicate bank entries (same txnId settled more than once)
      if (entries.length > 1) {
        duplicates.push({
          txnId,
          count: entries.length,
          entries: entries.map((e) => ({
            amount: e.amount,
            settlementDate: e.settlementDate,
            type: e.type,
          })),
        });
      }

      // Detect bank entries with no corresponding platform transaction
      if (!platformTxn) {
        // Separate invalid refunds from generally missing-in-platform entries
        const refundEntries = entries.filter((e) => e.type === "REFUND");
        const nonRefundEntries = entries.filter((e) => e.type !== "REFUND");

        for (const entry of refundEntries) {
          invalidRefunds.push({
            txnId,
            bankAmount: entry.amount,
            settlementDate: entry.settlementDate,
            reason: "REFUND has no corresponding platform transaction",
          });
        }

        for (const entry of nonRefundEntries) {
          missingInPlatform.push({
            txnId,
            bankAmount: entry.amount,
            settlementDate: entry.settlementDate,
            type: entry.type,
          });
        }
      }
    }

    // ── Step 5: Monthly aggregate sum check ──────────────────────────────────
    // Sums SUCCESS platform amounts and SETTLEMENT bank amounts by calendar month.
    // A gap here means the totals diverge even though no individual row exceeded
    // the per-transaction tolerance — the classic "rounding only shows when summed" case.
    const platformMonthlyTotals = new Map();
    const bankMonthlyTotals = new Map();

    for (const [, txn] of platformMap) {
      if (txn.status !== "SUCCESS") continue;
      const m = yearMonth(txn.date);
      platformMonthlyTotals.set(m, (platformMonthlyTotals.get(m) || 0) + txn.amount);
    }

    for (const [, entries] of bankMap) {
      for (const e of entries) {
        if (e.type !== "SETTLEMENT") continue;
        const m = yearMonth(e.settlementDate);
        bankMonthlyTotals.set(m, (bankMonthlyTotals.get(m) || 0) + e.amount);
      }
    }

    const allMonths = new Set([
      ...platformMonthlyTotals.keys(),
      ...bankMonthlyTotals.keys(),
    ]);

    for (const month of allMonths) {
      const pTotal = platformMonthlyTotals.get(month) || 0;
      const bTotal = bankMonthlyTotals.get(month) || 0;
      const diff = parseFloat((pTotal - bTotal).toFixed(4));
      if (Math.abs(diff) > 0.001) {
        roundingGaps.push({
          month,
          platformTotal: parseFloat(pTotal.toFixed(4)),
          bankTotal:     parseFloat(bTotal.toFixed(4)),
          difference:    diff,
        });
      }
    }

    // ── Build summary counts ─────────────────────────────────────────────────
    const summary = {
      totalPlatformTransactions: platformTransactions.length,
      totalBankSettlements: bankSettlements.length,
      missingInBankCount: missingInBank.length,
      missingInPlatformCount: missingInPlatform.length,
      amountMismatchCount: amountMismatches.length,
      duplicateCount: duplicates.length,
      delayedSettlementCount: delayedSettlements.length,
      invalidRefundCount: invalidRefunds.length,
      roundingGapCount: roundingGaps.length,
      totalIssues:
        missingInBank.length +
        missingInPlatform.length +
        amountMismatches.length +
        duplicates.length +
        delayedSettlements.length +
        invalidRefunds.length +
        roundingGaps.length,
    };

    res.json({
      summary,
      missingInBank,
      missingInPlatform,
      amountMismatches,
      duplicates,
      delayedSettlements,
      invalidRefunds,
      roundingGaps,
    });
  } catch (err) {
    res.status(500).json({ error: "Reconciliation failed", details: err.message });
  }
};

module.exports = { reconcile };
