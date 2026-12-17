const { CronJob } = require("cron");
const https = require("https");
const http = require("http");

// every 14 minutes send a GET requirest to the health endpoint
const job = new CronJob("*/14 * * * *", function () {
    const base = process.env.FRONTEND_URL;

    if (!base) return;

    const url = new URL("/health", base).href;

    const client = url.startsWith("https:") ? https : http;

    client
        .get(url, (res) => {
            if (res.statusCode >= 200 && res.statusCode < 300) {
                console.log("GET request sent successfully");
            } else {
                console.log("GET request failed", res.statusCode);
            }

            res.resume();
        })
        .on("error", (e) => {
            console.log("Error while sending request", e);
        })
})

module.exports = job;