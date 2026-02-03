import express from 'express';
import cors from 'cors';
import { createServer } from 'http';
import { Server } from 'socket.io';
import db from './db.js';
import crypto from 'crypto';

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, {
    cors: { origin: "*" }
});

app.use(cors());
app.use(express.json());

// Helper for Audit Hashing
async function createAuditEvent(entityType, entityId, action, actor, before, after) {
    try {
        const prevEvent = db.prepare('SELECT hash FROM audit_events ORDER BY timestamp DESC LIMIT 1').get();
        const prevHash = prevEvent ? prevEvent.hash : 'GENESIS';

        const id = `audit-${Date.now()}`;
        const timestamp = new Date().toISOString();
        const dataToHash = `${prevHash}${entityType}${entityId}${action}${actor}${timestamp}${JSON.stringify(after)}`;
        const hash = crypto.createHash('sha256').update(dataToHash).digest('hex');

        db.prepare(`
        INSERT INTO audit_events (id, entity_type, entity_id, action, actor, timestamp, before_json, after_json, hash, prev_hash)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, entityType, entityId, action, actor, timestamp, JSON.stringify(before), JSON.stringify(after), hash, prevHash);

        io.emit('AUDIT_EVENT', { id, entityType, entityId, action, actor, timestamp });
        return hash;
    } catch (err) {
        console.error("[AUDIT ERROR]", err);
    }
}

// Phase 2: Proactive Polling Loops
function startPolling() {
    setInterval(() => {
        try {
            const orchestrators = db.prepare('SELECT id, status FROM orchestrators').all();
            const updateOrc = db.prepare('UPDATE orchestrators SET api_calls_per_hour = api_calls_per_hour + ?, api_faults = api_faults + ?, last_heartbeat_at = CURRENT_TIMESTAMP WHERE id = ?');

            for (const orc of orchestrators) {
                const calls = Math.floor(Math.random() * 10) + 5;
                const faults = Math.random() > 0.95 ? 1 : 0;
                updateOrc.run(calls, faults, orc.id);
            }

            const currentOrcs = orchestrators.map(o => ({
                id: o.id,
                name: o.name,
                status: o.status,
                autoRecoveryEnabled: !!o.mesh_scan_enabled,
                apiCallsPerHour: o.api_calls_per_hour,
                apiFaults: o.api_faults
            }));

            io.emit('ORCHESTRATOR_LIVETICK', { orchestrators: currentOrcs, timestamp: new Date().toISOString() });
        } catch (err) {
            console.error("[POLLER ERROR]", err);
        }
    }, 5000);
}

startPolling();

// Routes
app.get('/api/settings', (req, res) => {
    const settings = db.prepare('SELECT * FROM system_settings WHERE id = 1').get();
    res.json({
        email: !!settings.email_notifs,
        sms: !!settings.sms_notifs,
        alertThreshold: settings.alert_threshold,
        isNeverStopEnabled: !!settings.is_never_stop_enabled,
        globalEmergencyStop: !!settings.global_emergency_stop,
        apiEndpointSyncUrl: settings.api_endpoint_sync_url,
        retentionDays: settings.retention_days
    });
});

app.post('/api/settings', async (req, res) => {
    const oldSettings = db.prepare('SELECT * FROM system_settings WHERE id = 1').get();
    const { email, sms, alertThreshold, isNeverStopEnabled, globalEmergencyStop } = req.body;

    const transaction = db.transaction(() => {
        db.prepare(`
            UPDATE system_settings 
            SET email_notifs = ?, sms_notifs = ?, alert_threshold = ?, is_never_stop_enabled = ?, global_emergency_stop = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = 1
        `).run(
            email !== undefined ? (email ? 1 : 0) : oldSettings.email_notifs,
            sms !== undefined ? (sms ? 1 : 0) : oldSettings.sms_notifs,
            alertThreshold || oldSettings.alert_threshold,
            isNeverStopEnabled !== undefined ? (isNeverStopEnabled ? 1 : 0) : oldSettings.is_never_stop_enabled,
            globalEmergencyStop !== undefined ? (globalEmergencyStop ? 1 : 0) : oldSettings.global_emergency_stop
        );
    });
    transaction();

    const newSettings = db.prepare('SELECT * FROM system_settings WHERE id = 1').get();
    await createAuditEvent('SystemSettings', '1', 'UPDATE_CONFIGURATION', 'admin', oldSettings, newSettings);

    io.emit('SETTINGS_UPDATED', req.body);
    res.json(req.body);
});

app.get('/api/agents', (req, res) => {
    const agents = db.prepare('SELECT * FROM worker_nodes').all();
    res.json(agents.map(a => ({
        id: a.id,
        orchestratorId: a.orchestrator_id,
        status: a.status,
        healthScore: a.health_score,
        capabilityTags: JSON.parse(a.tags || '[]'),
        metrics: JSON.parse(a.metrics_json || '{}')
    })));
});

app.post('/api/agents/:id/heartbeat', async (req, res) => {
    const { id } = req.params;
    const { metrics, status } = req.body;

    db.prepare(`
        UPDATE worker_nodes 
        SET status = ?, metrics_json = ?, last_seen_at = CURRENT_TIMESTAMP 
        WHERE id = ?
    `).run(status || 'BUSY', JSON.stringify(metrics), id);

    io.emit('AGENT_TELEMETRY', { id, metrics, status });
    res.json({ success: true });
});

app.post('/api/agents/:id/fault', async (req, res) => {
    const { id } = req.params;
    const { type, severity } = req.body;

    const oldAgent = db.prepare('SELECT * FROM worker_nodes WHERE id = ?').get(id);
    db.prepare("UPDATE worker_nodes SET status = 'ERROR', health_score = 0 WHERE id = ?").run(id);
    const newAgent = db.prepare('SELECT * FROM worker_nodes WHERE id = ?').get(id);

    await createAuditEvent('WorkerNode', id, 'INJECT_FAULT', 'admin', oldAgent, { ...newAgent, faultType: type, severity });

    io.emit('AGENT_FAULT', { id, type, severity });
    res.json({ success: true });
});

app.get('/api/orchestrators', (req, res) => {
    const orchestrators = db.prepare('SELECT * FROM orchestrators').all();
    res.json(orchestrators.map(o => ({
        id: o.id,
        name: o.name,
        status: o.status,
        autoRecoveryEnabled: !!o.mesh_scan_enabled,
        apiCallsPerHour: o.api_calls_per_hour,
        apiFaults: o.api_faults
    })));
});

app.get('/api/prompts', (req, res) => {
    const prompts = db.prepare('SELECT * FROM prompts').all();
    res.json(prompts.map(p => ({
        id: p.id,
        slug: p.name,
        liveVersion: p.live_version,
        draftVersion: p.draft_content ? 'v-draft' : undefined,
        hasUnpublishedChanges: !!p.draft_content,
        updatedAt: p.updated_at
    })));
});

app.get('/api/audit', (req, res) => {
    const audits = db.prepare('SELECT * FROM audit_events ORDER BY timestamp DESC LIMIT 100').all();
    res.json(audits.map(a => ({
        id: a.id,
        entityType: a.entity_type,
        entityId: a.entity_id,
        action: a.action,
        userId: a.actor,
        timestamp: a.timestamp
    })));
});

app.post('/api/orchestrators/:id/restart', async (req, res) => {
    const { id } = req.params;
    db.prepare('UPDATE orchestrators SET status = "IDLE", api_calls_per_hour = 0, api_faults = 0 WHERE id = ?').run(id);
    const orc = db.prepare('SELECT * FROM orchestrators WHERE id = ?').get(id);
    await createAuditEvent('Orchestrator', id, 'RESTART_POLLER', 'admin', {}, orc);
    res.json(orc);
});

app.post('/api/orchestrators/:id/kill', async (req, res) => {
    const { id } = req.params;
    const oldOrc = db.prepare('SELECT * FROM orchestrators WHERE id = ?').get(id);
    db.prepare('UPDATE orchestrators SET status = "ERROR" WHERE id = ?').run(id);
    const orc = db.prepare('SELECT * FROM orchestrators WHERE id = ?').get(id);
    await createAuditEvent('Orchestrator', id, 'SYSTEM_KILL', 'admin', oldOrc, orc);
    res.json(orc);
});

app.post('/api/orchestrators/:id/toggle-scan', async (req, res) => {
    const { id } = req.params;
    const { enabled } = req.body;
    const oldOrc = db.prepare('SELECT * FROM orchestrators WHERE id = ?').get(id);
    db.prepare('UPDATE orchestrators SET mesh_scan_enabled = ? WHERE id = ?').run(enabled ? 1 : 0, id);
    const newOrc = db.prepare('SELECT * FROM orchestrators WHERE id = ?').get(id);
    await createAuditEvent('Orchestrator', id, enabled ? 'ENABLE_MESH_SCAN' : 'DISABLE_MESH_SCAN', 'admin', oldOrc, newOrc);
    res.json(newOrc);
});

app.post('/api/swarm/trigger', async (req, res) => {
    const agents = db.prepare('SELECT id FROM worker_nodes').all();
    const newTasks = agents.map((a, i) => ({
        id: `task-swarm-${Date.now()}-${i}`,
        label: `Site Analysis Node ${i + 1}`,
        assignedTo: a.id,
        priority: Math.random() > 0.8 ? 'high' : 'medium'
    }));

    const insertTask = db.prepare('INSERT INTO tasks (id, label, assigned_to, priority) VALUES (?, ?, ?, ?)');
    const updateAgent = db.prepare('UPDATE worker_nodes SET status = "BUSY" WHERE id = ?');

    const transaction = db.transaction(() => {
        for (const task of newTasks) {
            insertTask.run(task.id, task.label, task.assignedTo, task.priority);
            updateAgent.run(task.assignedTo);
        }
    });
    transaction();

    await createAuditEvent('Swarm', 'GLOBAL', 'TRIGGER_WORKFLOW', 'admin', {}, { taskCount: newTasks.length });

    io.emit('SWARM_WORKFLOW_STARTED', { tasks: newTasks });
    res.json({ success: true });
});

const PORT = process.env.PORT || 3001;
httpServer.listen(PORT, () => {
    console.log(`[OEOC SERVER] Running on port ${PORT}`);
});
