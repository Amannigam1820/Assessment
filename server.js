require("dotenv").config();
const express = require("express");
const cors = require("cors");
const mongoose = require("mongoose");

const transactionRoutes = require("./routes/transactionRoutes");
const reconcileRoutes = require("./routes/reconcileRoutes");
const seedRoutes = require("./routes/seedRoutes");

const app = express();

app.use(cors());
app.use(express.json());

// Mount routes
app.use("/", seedRoutes);
app.use("/", transactionRoutes);
app.use("/", reconcileRoutes);

// Health check
app.get("/health", (req, res) => res.json({ status: "ok" }));

// Global error handler
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ error: "Internal server error", details: err.message });
});

const PORT = process.env.PORT || 5000;
const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/payment_reconciliation";

mongoose
  .connect(MONGO_URI)
  .then(() => {
    console.log("Connected to MongoDB");
    app.listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`));
  })
  .catch((err) => {
    console.error("MongoDB connection failed:", err.message);
    process.exit(1);
  });
