const PlatformTransaction = require("../models/PlatformTransaction");
const BankSettlement = require("../models/BankSettlement");

/**
 * GET /transactions
 * Returns all platform transactions and bank settlements.
 */
const getAllTransactions = async (req, res) => {
  try {
    const [platformTransactions, bankSettlements] = await Promise.all([
      PlatformTransaction.find().sort({ date: 1 }),
      BankSettlement.find().sort({ settlementDate: 1 }),
    ]);

    res.json({
      platformTransactions,
      bankSettlements,
      summary: {
        platformCount: platformTransactions.length,
        bankCount: bankSettlements.length,
      },
    });
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch transactions", details: err.message });
  }
};

module.exports = { getAllTransactions };
