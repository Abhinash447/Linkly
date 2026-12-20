const { CronJob } = require("cron");
const https = require("https");
const http = require("http");

// Every 14 minutes, send a GET request to the backend health endpoint.
const job = new CronJob("*/14 * * * *", function () {
    const base = process.env.BACKEND_URL || process.env.RENDER_EXTERNAL_URL;

    if (!base) {
        console.error("Keep-alive request skipped: set BACKEND_URL to the backend service URL.");
        return;
    }

    let url;
    try {
        url = new URL("/health", base).href;
    } catch (error) {
        console.error("Keep-alive request skipped: invalid backend service URL.", error.message);
        return;
    }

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