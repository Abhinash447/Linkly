const redis = require("../redis");

// Atomic: increment, set expiry only on first hit, return count + TTL
const script = `
local current = redis.call("INCR", KEYS[1])
if current == 1 then
  redis.call("EXPIRE", KEYS[1], ARGV[1])
end
local ttl = redis.call("TTL", KEYS[1])
return { current, ttl }
`;

const rateLimiter = ({ keyPrefix, limit, windowSeconds }) => {
  return async (req, res, next) => {
    // Use req.user.id if logged in, otherwise the IP
    const identifier = req.user?.id || req.ip;
    const key = `rate:${keyPrefix}:${identifier}`;

    try {
      const [count, ttl] = await redis.eval(script, 1, key, windowSeconds);

      res.set({
        "X-RateLimit-Limit": limit,
        "X-RateLimit-Remaining": Math.max(0, limit - count),
        "X-RateLimit-Reset": ttl,
      });

      if (count > limit) {
        res.set("Retry-After", ttl);
        return res.status(429).json({
          error: "Too many requests. Please try again later.",
          retryAfterSeconds: ttl,
        });
      }

      next();
    } catch (err) {
      // Fail open: if Redis is down, let the request through
      console.error("Rate limiter error:", err.message);
      next();
    }
  };
};

module.exports = rateLimiter;
