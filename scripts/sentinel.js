import { spawn } from 'child_process';
import http from 'http';

/**
 * OEOC Resilience Sentinel (ESM)
 * Monitors the Vite dev server and auto-restarts if it crashes or becomes unresponsive.
 */

const CONFIG = {
    command: process.platform === 'win32' ? 'npm.cmd' : 'npm',
    args: ['run', 'dev'],
    url: 'http://localhost:3000',
    checkInterval: 10000, // 10s
    maxRetries: 10,
    cwd: process.cwd()
};

let child = null;
let restartCount = 0;

function startProcess() {
    console.log(`[SENTINEL] Starting ${CONFIG.command} ${CONFIG.args.join(' ')}...`);

    child = spawn(CONFIG.command, CONFIG.args, {
        cwd: CONFIG.cwd,
        stdio: 'inherit',
        shell: true
    });

    child.on('exit', (code) => {
        console.log(`[SENTINEL] Process exited with code ${code}`);
        if (restartCount < CONFIG.maxRetries) {
            restartCount++;
            console.log(`[SENTINEL] Restarting... (${restartCount}/${CONFIG.maxRetries})`);
            setTimeout(startProcess, 2000);
        } else {
            console.error('[SENTINEL] Max retries reached. Emergency stop engaged.');
            process.exit(1);
        }
    });

    child.on('error', (err) => {
        console.error(`[SENTINEL] Failed to start process: ${err.message}`);
    });
}

function checkHealth() {
    const req = http.get(CONFIG.url, (res) => {
        if (res.statusCode === 200) {
            restartCount = 0; // Reset on success
        } else {
            console.warn(`[SENTINEL] Health check failed with status: ${res.statusCode}`);
        }
    });

    req.on('error', (err) => {
        console.warn(`[SENTINEL] Server unreachable: ${err.message}`);
    });

    req.end();
}

// Initial Start
startProcess();

// Periodic Health Checks
setInterval(checkHealth, CONFIG.checkInterval);

process.on('SIGINT', () => {
    if (child) child.kill();
    process.exit();
});
