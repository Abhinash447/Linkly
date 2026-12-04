const express = require("express");
const router = express.Router();

const {
  handleCreateShortUrl,
  handleRedirectURL,
  handleGetAnalytics,
  handleGetAllUrls,
  handleDeleteUrl,
} = require("../controllers/url");

const { authenticate } = require("../middleware/authMiddleware");
const {optionalAuthenticate} = require("../middleware/optionalAuthMiddleware");

const rateLimiter = require("../middleware/rateLimiter");

// Create URL: Guest + Logged-in users
router.post(
  "/",
  rateLimiter({keyPrefix: "create", limit: 10, windowSeconds: 60}),
  optionalAuthenticate,
  handleCreateShortUrl
);

// Get only logged-in user's URLs
router.get(
  "/urls",
  rateLimiter({ keyPrefix: "urls", limit: 30, windowSeconds: 60 }),
  authenticate,
  handleGetAllUrls,
);

// Analytics: Only authenticated owner
router.get(
  "/analytics/:short_code",
  rateLimiter({keyPrefix: "analytics", limit: 30, windowSeconds: 60}),
  authenticate,
  handleGetAnalytics);

// Delete: Only authenticated owner
router.delete("/urls/:short_code", authenticate, handleDeleteUrl);

// Redirect: Everyone
router.get(
  "/:short_code",
  rateLimiter({keyPrefix: "redirect", limit: 40, windowSeconds: 60}),
  handleRedirectURL
);

module.exports = router;
