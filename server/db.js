import Database from 'better-sqlite3';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dbPath = join(__dirname, 'oeoc.db');

const db = new Database(dbPath);

// Initialize Schema
db.exec(`
  CREATE TABLE IF NOT EXISTS orchestrators (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    status TEXT NOT NULL,
    polling_enabled INTEGER DEFAULT 1,
    last_heartbeat_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    api_calls_per_hour INTEGER DEFAULT 0,
    api_faults INTEGER DEFAULT 0,
    mesh_scan_enabled INTEGER DEFAULT 1,
    version TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS worker_nodes (
    id TEXT PRIMARY KEY,
    orchestrator_id TEXT,
    status TEXT NOT NULL,
    health_score REAL DEFAULT 100,
    heartbeat_ms INTEGER DEFAULT 0,
    error_rate REAL DEFAULT 0,
    tags TEXT, -- JSON array
    last_seen_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    current_task_id TEXT,
    metrics_json TEXT, -- JSON blob
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (orchestrator_id) REFERENCES orchestrators(id)
  );

  CREATE TABLE IF NOT EXISTS prompts (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    live_version TEXT,
    draft_content TEXT,
    published_content TEXT,
    tokens_estimate INTEGER DEFAULT 0,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS system_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1), -- Single row
    email_notifs INTEGER DEFAULT 1,
    sms_notifs INTEGER DEFAULT 0,
    alert_threshold TEXT DEFAULT 'ERROR',
    api_endpoint_sync_url TEXT,
    retention_days INTEGER DEFAULT 90,
    is_never_stop_enabled INTEGER DEFAULT 1,
    global_emergency_stop INTEGER DEFAULT 0,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS audit_events (
    id TEXT PRIMARY KEY,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    action TEXT NOT NULL,
    actor TEXT NOT NULL,
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
    before_json TEXT,
    after_json TEXT,
    hash TEXT NOT NULL,
    prev_hash TEXT
  );

  CREATE TABLE IF NOT EXISTS workflows (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    version TEXT NOT NULL,
    steps INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    assigned_to TEXT,
    priority TEXT NOT NULL,
    workflow_id TEXT,
    status TEXT DEFAULT 'PENDING',
    FOREIGN KEY (workflow_id) REFERENCES workflows(id),
    FOREIGN KEY (assigned_to) REFERENCES worker_nodes(id)
  );
`);

// Seed initial data if empty
const orchestratorCount = db.prepare('SELECT COUNT(*) as count FROM orchestrators').get().count;
if (orchestratorCount === 0) {
    const insertOrc = db.prepare('INSERT INTO orchestrators (id, name, status, version) VALUES (?, ?, ?, ?)');
    ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon'].forEach((name, i) => {
        insertOrc.run(`o${i + 1}`, `Brain ${name}`, 'IDLE', 'v1.0.0');
    });

    const insertSetting = db.prepare('INSERT INTO system_settings (id, email_notifs, sms_notifs) VALUES (1, 1, 0)');
    insertSetting.run();

    // Seed Prompts
    const insertPrompt = db.prepare('INSERT INTO prompts (id, name, live_version, published_content) VALUES (?, ?, ?, ?)');
    insertPrompt.run('p1', 'inspector-reasoning', 'v14', 'Analyze construction site images for OSHA violations.');
    insertPrompt.run('p2', 'safety-evaluator', 'v22', 'Check scaffolding and fall protection.');
    insertPrompt.run('p3', 'procurement-bot-v2', 'v03', 'Manage material intake and logistics.');

    // Seed Worker Nodes
    const insertNode = db.prepare('INSERT INTO worker_nodes (id, orchestrator_id, status, health_score, tags, metrics_json) VALUES (?, ?, ?, ?, ?, ?)');
    for (let i = 1; i <= 5; i++) {
        insertNode.run(
            `node-${i}`,
            `o${(i % 5) + 1}`,
            'IDLE',
            95 + Math.random() * 5,
            JSON.stringify(['OSHA', 'Safety', 'Site-Inspection']),
            JSON.stringify({ latency: 42 + i, cpuUsage: 12 + i, memoryUsage: 45, uptime: 3600, lastSync: new Date().toISOString() })
        );
    }
}

export default db;
