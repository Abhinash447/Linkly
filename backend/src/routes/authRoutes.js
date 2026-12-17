const express = require("express");
const router = express.Router();
const { handleSignup, handleLogin, handleMe } = require("../controllers/auth.js");
const { authenticate } = require("../middleware/authMiddleware");
const rateLimiter = require("../middleware/rateLimiter.js");


// router.post(
//     "/signup",
//     rateLimiter({keyPrefix: "signup", limit: 15, windowSeconds: 60}),
//     handleSignup
// );

router.post("/signup", (req, res, next) => {
  console.log("Signup route is hitting", req.method);
  next();
})

router.post(
  "/login",
  rateLimiter({ keyPrefix: "login", limit: 15, windowSeconds: 60 }),
  handleLogin,
);

router.get(
  "/me",
  rateLimiter({ keyPrefix: "profile", limit: 10, windowSeconds: 60 }),
  authenticate,
  handleMe,
);

module.exports = router;