const mongoose = require("mongoose");

const bankSettlementSchema = new mongoose.Schema(
  {
    txnId: {
      type: String,
      required: true,
      trim: true,
    },
    amount: {
      type: Number,
      required: true,
    },
    settlementDate: {
      type: Date,
      required: true,
    },
    type: {
      type: String,
      enum: ["SETTLEMENT", "REFUND"],
      required: true,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("BankSettlement", bankSettlementSchema);
