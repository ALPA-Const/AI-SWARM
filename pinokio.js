module.exports = {
    run: [{
        method: "shell.run",
        params: {
            message: "node scripts/sentinel.js",
            on: [{
                "event": "/[SENTINEL] Health check failed/i",
                "done": true
            }]
        }
    }]
}
