require("dotenv").config();
const express = require("express");
const cors = require("cors");
const axios = require("axios");
const { pool } = require("./config/db");
const urlRoutes = require("./routes/urlRoutes");
const authRoutes = require("./routes/authRoutes");
const job = require("./lib/cron.js");

const app = express();
const PORT = process.env.PORT || 8000;

app.set("trust proxy", 1);

// Middlewares
app.use(express.json());
// `extended` is the Express option that enables URL-encoded form parsing.
app.use(express.urlencoded({ extended: true }));
app.use(cors());

// HEALTH CHECK
app.get("/health", async (req, res) => {
  try {
    await pool.query("SELECT 1");
    
    res.status(200).json({
      ok: true,
      database: "connected",
    });
  } catch (error) {
    console.error("Database health check failed:", error.message);

    res.status(503).json({
      ok: false,
      database: "unavailable",
    });
  }
})

app.use("/", urlRoutes);
app.use("/api/auth", authRoutes);

// Server is running
app.listen(PORT, () => {
  console.log(`Server is running on PORT: ${PORT}`);

  if (process.env.NODE_ENV === "production") {
    job.start();
  }
});
