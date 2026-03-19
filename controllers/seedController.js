const PlatformTransaction = require("../models/PlatformTransaction");
const BankSettlement = require("../models/BankSettlement");

/**
 * POST /seed
 * Clears existing data and inserts sample records covering all 4 edge cases:
 *   1. Delayed settlement  – platform in Jan, bank settles in Feb
 *   2. Rounding mismatch   – platform: 100.00, bank: 99.99
 *   3. Duplicate bank entry – same txnId appears twice in bank
 *   4. Refund without original – bank has a REFUND for a txnId not in platform
 */
const seedData = async (req, res) => {
  try {
    // Wipe both collections before seeding
    await PlatformTransaction.deleteMany({});
    await BankSettlement.deleteMany({});

    // ─── Platform Transactions ────────────────────────────────────────────────
    const platformTransactions = [
      // Normal matched transaction
      { txnId: "TXN001", amount: 250.0,  date: new Date("2024-01-10"), status: "SUCCESS" },
      { txnId: "TXN002", amount: 500.0,  date: new Date("2024-01-12"), status: "SUCCESS" },
      // Edge case 1 – recorded in January, will be settled in February
      { txnId: "TXN003", amount: 750.0,  date: new Date("2024-01-28"), status: "SUCCESS" },
      // Edge case 2 – will have a rounding mismatch in bank (100 vs 99.99)
      { txnId: "TXN004", amount: 100.0,  date: new Date("2024-01-15"), status: "SUCCESS" },
      // Edge case 3 – will appear twice in bank (duplicate)
      { txnId: "TXN005", amount: 300.0,  date: new Date("2024-01-18"), status: "SUCCESS" },
      // Transaction missing in bank entirely
      { txnId: "TXN006", amount: 175.5,  date: new Date("2024-01-20"), status: "SUCCESS" },
      // FAILED transaction – should be excluded from reconciliation expectations
      { txnId: "TXN007", amount: 90.0,   date: new Date("2024-01-22"), status: "FAILED" },
      // Another normal matched transaction
      { txnId: "TXN008", amount: 420.0,  date: new Date("2024-02-05"), status: "SUCCESS" },
      // Edge case: rounding batch — each individual diff is within ±₹0.01 tolerance so no
      // single row is flagged, but the March month-end totals diverge by ₹0.01 when summed
      // (₹33.334 + ₹33.333 + ₹33.333 = ₹100.000 platform vs ₹99.990 bank)
      { txnId: "TXN011", amount: 33.334, date: new Date("2024-03-05"), status: "SUCCESS" },
      { txnId: "TXN012", amount: 33.333, date: new Date("2024-03-07"), status: "SUCCESS" },
      { txnId: "TXN013", amount: 33.333, date: new Date("2024-03-09"), status: "SUCCESS" },
    ];

    // ─── Bank Settlements ─────────────────────────────────────────────────────
    const bankSettlements = [
      // Normal settlements matching platform records
      { txnId: "TXN001", amount: 250.0,  settlementDate: new Date("2024-01-11"), type: "SETTLEMENT" },
      { txnId: "TXN002", amount: 500.0,  settlementDate: new Date("2024-01-13"), type: "SETTLEMENT" },
      // Edge case 1 – TXN003 was in January but settles in February (delayed)
      { txnId: "TXN003", amount: 750.0,  settlementDate: new Date("2024-02-02"), type: "SETTLEMENT" },
      // Edge case 2 – rounding mismatch: platform has 100.00, bank has 99.99
      { txnId: "TXN004", amount: 99.99,  settlementDate: new Date("2024-01-16"), type: "SETTLEMENT" },
      // Edge case 3 – TXN005 appears twice (duplicate bank entry)
      { txnId: "TXN005", amount: 300.0,  settlementDate: new Date("2024-01-19"), type: "SETTLEMENT" },
      { txnId: "TXN005", amount: 300.0,  settlementDate: new Date("2024-01-20"), type: "SETTLEMENT" },
      // TXN006 is intentionally absent from bank (missing in bank)
      // Edge case 4 – REFUND for TXN009 which has no platform transaction
      { txnId: "TXN009", amount: 60.0,   settlementDate: new Date("2024-01-25"), type: "REFUND" },
      // Normal settlement for February transaction
      { txnId: "TXN008", amount: 420.0,  settlementDate: new Date("2024-02-06"), type: "SETTLEMENT" },
      // Bank settlement for a txnId not in platform at all (missing in platform)
      { txnId: "TXN010", amount: 199.0,  settlementDate: new Date("2024-01-30"), type: "SETTLEMENT" },
      // Rounding batch settlements — each amount rounds down to ₹33.33 (diff < ₹0.01 per row)
      { txnId: "TXN011", amount: 33.33,  settlementDate: new Date("2024-03-06"), type: "SETTLEMENT" },
      { txnId: "TXN012", amount: 33.33,  settlementDate: new Date("2024-03-08"), type: "SETTLEMENT" },
      { txnId: "TXN013", amount: 33.33,  settlementDate: new Date("2024-03-10"), type: "SETTLEMENT" },
    ];

    await PlatformTransaction.insertMany(platformTransactions);
    await BankSettlement.insertMany(bankSettlements);

    res.status(201).json({
      message: "Seed data inserted successfully",
      platformCount: platformTransactions.length,
      bankCount: bankSettlements.length,
    });
  } catch (err) {
    res.status(500).json({ error: "Seeding failed", details: err.message });
  }
};

module.exports = { seedData };
