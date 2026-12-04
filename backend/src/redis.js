const Redis = require("ioredis");

const redis = new Redis(process.env.REDIS_URL || "redis://localhost:6379", {
  maxRetriesPerRequest: 1, // a command fails after 1 attempt instead of retrying
  enableOfflineQueue: false, // fail immediately when not connected
  connectTimeout: 2000,
  retryStrategy: (times) => Math.min(times * 500, 5000), // keep reconnecting in the background
});

redis.on("connect", () => console.log("Redis connecting..."));
redis.on("ready", () => console.log("Redis is ready!"));
redis.on("error", (err) => console.error("Redis error:", err.message));
redis.on("close", () => console.log("Redis connection closed"));

module.exports = redis;
