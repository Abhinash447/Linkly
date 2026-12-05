const { pool } = require("../config/db");
const crypto = require("crypto");
const redis = require("../redis");
const { json } = require("stream/consumers");
const geoip = require("geoip-lite");

const alphabet =
  "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";

function generateBase62Standard(length = 6) {
  let result = "";

  for (let i = 0; i < length; i++) {
    result += alphabet[crypto.randomInt(alphabet.length)];
  }

  return result;
}

function isValidHttpUrl(value) {
  if (typeof value !== "string" || !value.trim()) {
    return false;
  }

  try {
    const url = new URL(value.trim());

    return ["http:", "https:"].includes(url.protocol) && Boolean(url.hostname);
  } catch (_) {
    return false;
  }
}

const handleCreateShortUrl = async (req, res) => {
  const { original_url } = req.body ?? {};

  // 1. Validation
  if (typeof original_url !== "string" || !original_url.trim()) {
    return res.status(400).json({ error: "url required" });
  }

  const normalizedUrl = original_url.trim();

  if (!isValidHttpUrl(normalizedUrl)) {
    return res.status(422).json({ error: "Please enter a valid URL" });
  }

  // 2. Database Insertion with Safe Retry Limit
  const MAX_RETRIES = 5;

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const short_code = generateBase62Standard();

      const insertQuery = `
        INSERT INTO short_urls (original_url, short_code, created_at, user_id)
        VALUES ($1, $2, NOW(), $3)
        RETURNING short_code;
      `;

      // Use the trimmed, normalized URL
      await pool.query(insertQuery, [
        normalizedUrl,
        short_code,
        req.user?.id ?? null,
      ]);

      return res.status(201).json({
        message: "Short url created",
        short_code: short_code,
      });
    } catch (err) {
      // PostgreSQL unique violation error code is '23505'
      const isUniqueViolation = err.code === "23505";

      // If it's a collision and we haven't hit the max retries, loop again
      if (isUniqueViolation && attempt < MAX_RETRIES) {
        continue;
      }

      // If it's a different DB error or we ran out of retries, fail out
      console.error("Database error during short URL creation:", err);
      return res.status(500).json({ error: "Internal server error" });
    }
  }
};

// Country
const getCountry = (req) => {
  const ip = req.ip; // needs app.set("trust proxy", 1) when deployed
  const geo = geoip.lookup(ip);
  return geo?.country || null;
}

const REDIRECT_TTL_SECONDS = 60;

// Records a click in one atomic statement

const trackClick = async (id, country = null) => {
  try {
    await pool.query(
      `UPDATE short_urls
       SET clicks_count = clicks_count + 1
       WHERE id = $1
       RETURNING id, clicks_count`,
      [id],
    );

    await pool.query(
      `INSERT INTO click_events
       (short_url_id, clicked_at, country)
       VALUES ($1, NOW(), $2)
       RETURNING *`,
      [id, country],
    );
  } catch (err) {
    console.error("Click tracking failed:", err.message);
  }
};


const handleRedirectURL = async (req, res) => {
  const { short_code } = req.params;
  const cacheKey = `short:${short_code}`;
  const country = getCountry(req); // from the geoip step, or just use null for now
  try {
    // 1. Cache first
    try {
      const cached = await redis.get(cacheKey);

      if (cached) {
        const { id, original_url } = JSON.parse(cached);

        await trackClick(id, country); // cache hit: no await, don't slow the redirect

        return res.redirect(302, original_url);
      }
    } catch (cacheErr) {
      console.error("Cache read failed:", cacheErr.message);
    }

    // 2. Cache miss: database
    const result = await pool.query(
      `SELECT id, original_url FROM short_urls WHERE short_code = $1`,
      [short_code],
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Short URL not found!" });
    }

    const { id, original_url } = result.rows[0];

    // 3. Save to cache
    try {
      await redis.set(
        cacheKey,
        JSON.stringify({ id, original_url }),
        "EX",
        REDIRECT_TTL_SECONDS,
      );
    } catch (cacheErr) {
      console.error("Cache write failed:", cacheErr.message);
    }

    await trackClick(id, country); // cache miss: also count it
    return res.redirect(302, original_url);
  } catch (err) {
    console.error("Redirect failed:", err);
    return res.status(500).json({ error: "Internal server error" });
  }
};

const handleDeleteUrl = async (req, res) => {
  const { short_code } = req.params;

  try {
    const result = await pool.query(
      `DELETE FROM short_urls
       WHERE short_code = $1 AND user_id = $2
       RETURNING id`,
      [short_code, req.user.id],
    );

    if (result.rowCount === 0) {
      return res.status(404).json({
        success: false,
        message: "URL not found or you don't have permission to delete it",
      });
    }

    return res.status(200).json({
      success: true,
      message: "URL deleted successfully",
    });
  } catch (err) {
    console.error("Delete URL error:", err);

    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};

const ANALYTICS_TTL_SECONDS = 60;

const handleGetAnalytics = async (req, res) => {
  const { short_code } = req.params;
  const cacheKey = `analytics:${req.user.id}:{short_code}`;

  try {
    // Try cache first (fall though to DB if redis falls)
    try {
      const cached = await redis.get(cacheKey);

      if (cached) {
        res.set("X-Cache", "HIT");
        return res.json(JSON.parse(cached));
      }
    } catch (cacheErr) {
      console.error('Analytics cache read faild:', cacheErr.message);
    }

    // Cache miss: query the DB
    const metadataResult = await pool.query(
      `SELECT id, clicks_count
      FROM short_urls
      WHERE short_code = $1 AND user_id = $2`,
      [short_code, req.user.id],
    );

    if (metadataResult.rows.length === 0) {
      return res.status(404).json({
        error: "Short URL not found",
      });
    }

    const { id, clicks_count } = metadataResult.rows[0];

    const [countryResult, dailyResult] = await Promise.all([
      pool.query(
        `SELECT
          COALESCE(country, 'Unknown') AS country,
          COUNT(*)::int AS clicks
          FROM click_events
          WHERE short_url_id = $1
          GROUP BY country
          ORDER BY clicks DESC`,
        [id],
      ),

      pool.query(
        `SELECT
              DATE(clicked_at) AS day,
              COUNT(*)::int AS clicks
              FROM click_events
              WHERE short_url_id = $1
              GROUP BY DATE(clicked_at)
              ORDER BY day ASC`,
        [id],
      ),
    ]);

    const payload = {
      shortCode: short_code,
      totalClickes: clicks_count,
      clicksByCountry: countryResult.rows,
      clicksByDay: dailyResult.rows,
    }

    // save to cache
    try {
      await redis.set(
        cacheKey,
        JSON.stringify(payload),
        "EX", 
        ANALYTICS_TTL_SECONDS
      )
    } catch (cacheErr) {
      console.error("Analytics cache write failed:", cacheErr);
    }

    res.set("X-Cache", "MISS");
    return res.json(payload);
  } catch (err) {
    console.error("Analytics error:", err);

    return res.status(500).json({
      error: "Internal server error",
    });
  }
};

const URLS_TTL_SECONDS = 60;

const handleGetAllUrls = async (req, res) => {
  const cacheKey = `urls:${req.user.id}`;

  try {
    // 1. Try cache first
    try {
      const cached = await redis.get(cacheKey);
      if (cached) {
        res.set("X-Cache", "HIT");
        return res.json(JSON.parse(cached));
      }
    } catch (cacheErr) {
      console.error("URLs cache read failed:", cacheErr.message);
    }

    // 2. Cache miss: query the DB
    const result = await pool.query(
      `SELECT original_url, short_code, created_at, clicks_count
       FROM short_urls
       WHERE user_id = $1
       ORDER BY created_at DESC`,
      [req.user.id],
    );

    const urls = result.rows.map((row) => ({
      original_url: row.original_url,
      short_url: row.short_code,
      date: row.created_at,
      clicks: row.clicks_count,
    }));

    // 3. Store in cache
    try {
      await redis.set(cacheKey, JSON.stringify(urls), "EX", URLS_TTL_SECONDS);
    } catch (cacheErr) {
      console.error("URLs cache write failed:", cacheErr.message);
    }

    res.set("X-Cache", "MISS");
    return res.json(urls);
  } catch (err) {
    console.error("Get all URLs error:", err);
    return res.status(500).json({ error: "Internal server error" });
  }
};

module.exports = {
  handleCreateShortUrl,
  handleRedirectURL,
  handleGetAnalytics,
  handleGetAllUrls,
  handleDeleteUrl,
};
