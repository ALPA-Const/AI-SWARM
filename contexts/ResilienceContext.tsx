import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { GoogleGenAI } from "@google/genai";
import { io } from 'socket.io-client';
import { Agent, AgentTask, ResilienceEvent, EntityStatus } from '../types';

const API_BASE = 'http://localhost:3001';
const socket = io(API_BASE);

interface ResilienceContextType {
  agents: Agent[];
  tasks: AgentTask[];
  events: ResilienceEvent[];
  isNeverStopEnabled: boolean;
  setIsNeverStopEnabled: (val: boolean) => void;
  injectFault: (agentId: string) => void;
  recoverAgent: (agentId: string) => void;
  triggerCascadeFailure: () => void;
  triggerStressTest: () => void;
  globalEmergencyStop: boolean;
  toggleEmergencyStop: () => void;
  isAIThinking: boolean;
  aiReasoning: string;
  triggerSwarmWorkflow: () => void;
  activeWorkflowProgress: number;
  sentinelStatus: 'ACTIVE' | 'ERROR' | 'OFFLINE';
  sentinelHeartbeat: number;
}

const ResilienceContext = createContext<ResilienceContextType | undefined>(undefined);

export const ResilienceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [tasks, setTasks] = useState<AgentTask[]>([]);
  const [events, setEvents] = useState<ResilienceEvent[]>([]);
  const [isNeverStopEnabled, setIsNeverStopEnabled] = useState(true);
  const [globalEmergencyStop, setGlobalEmergencyStop] = useState(false);
  const [isAIThinking, setIsAIThinking] = useState(false);
  const [aiReasoning, setAiReasoning] = useState("");
  const [activeWorkflowProgress, setActiveWorkflowProgress] = useState(0);
  const [sentinelStatus, setSentinelStatus] = useState<'ACTIVE' | 'ERROR' | 'OFFLINE'>('ACTIVE');
  const [sentinelHeartbeat, setSentinelHeartbeat] = useState(0);

  const processingRef = useRef<Set<string>>(new Set());

  // Initial Fetch
  useEffect(() => {
    const fetchData = async () => {
      try {
        console.log('[OEOC] Starting initial data fetch...');
        const [settingsRes, agentsRes, auditRes] = await Promise.all([
          fetch(`${API_BASE}/api/settings`),
          fetch(`${API_BASE}/api/agents`),
          fetch(`${API_BASE}/api/audit`)
        ]);

        console.log('[OEOC] Responses received, parsing JSON...');
        const settings = (await settingsRes.json()) || {};
        const agentsData = (await agentsRes.json()) || [];
        const audit = (await auditRes.json()) || [];

        console.log('[OEOC] Data parsed:', { settings, agentsCount: agentsData.length, auditCount: audit.length });

        setIsNeverStopEnabled(!!settings.isNeverStopEnabled);
        setGlobalEmergencyStop(!!settings.globalEmergencyStop);
        setAgents(Array.isArray(agentsData) ? agentsData : []);
        setEvents(Array.isArray(audit) ? audit : []);

        console.log('[OEOC] Initial fetch complete!');
      } catch (err) {
        console.error("[OEOC] Sync Error:", err);
        setSentinelStatus('ERROR');
      }
    };

    fetchData();

    // Socket Listeners
    socket.on('SETTINGS_UPDATED', (payload) => {
      setIsNeverStopEnabled(payload.isNeverStopEnabled);
      setGlobalEmergencyStop(payload.globalEmergencyStop);
    });

    socket.on('AUDIT_EVENT', (event) => {
      setEvents(prev => [event, ...prev].slice(0, 50));
    });

    socket.on('SWARM_WORKFLOW_STARTED', (payload) => {
      setTasks(payload.tasks);
      setActiveWorkflowProgress(1);
    });

    return () => {
      socket.off('SETTINGS_UPDATED');
      socket.off('AUDIT_EVENT');
      socket.off('SWARM_WORKFLOW_STARTED');
    };
  }, []);

  const updateSettings = async (updates: Partial<any>) => {
    try {
      const current = {
        isNeverStopEnabled,
        globalEmergencyStop,
        email: true,
        sms: false,
        alertThreshold: 'ERROR'
      };
      const res = await fetch(`${API_BASE}/api/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...current, ...updates })
      });
      return await res.json();
    } catch (err) {
      console.error("Settings Update Failed:", err);
    }
  };

  const handleReassignment = useCallback(async (orphanedTask: AgentTask, failedAgentId: string, reason: 'FAILURE' | 'STALE' | 'DEGRADED') => {
    if (processingRef.current.has(orphanedTask.id) || globalEmergencyStop) return;

    processingRef.current.add(orphanedTask.id);
    setIsAIThinking(true);

    const reasonText = reason === 'FAILURE' ? 'Hardware Failure' : reason === 'STALE' ? 'Heartbeat Timeout' : 'Proactive Re-balancing';
    setAiReasoning(`OEOC Manager: ${reasonText} on ${failedAgentId}. Analyzing construction site context...`);

    try {
      const healthyAgentsData = agents.filter(a => a.status === EntityStatus.IDLE && a.healthScore > 75);
      if (healthyAgentsData.length === 0) throw new Error("Resource Exhaustion");

      const ai = new GoogleGenAI({ apiKey: import.meta.env.VITE_GEMINI_API_KEY });
      const prompt = `
        ROLE: OEOC Swarm Manager. Node ${failedAgentId} experienced ${reasonText}.
        ORPHANED TASK: "${orphanedTask.label}"
        STANDBY NODES: ${healthyAgentsData.map(c => c.id).join(', ')}
        DECISION: Choose target ID and explain.
        FORMAT: TARGET: [ID] THOUGHT: [Logic]
      `;

      const callAIWithRetry = async (retries = 3, delay = 1000): Promise<any> => {
        try {
          return await ai.models.generateContent({
            model: 'gemini-1.5-flash',
            contents: prompt
          });
        } catch (err: any) {
          if (retries > 0 && err?.status === 429) {
            setAiReasoning(`OEOC Resiliency: Rate limit detected. Backing off ${delay}ms...`);
            await new Promise(r => setTimeout(r, delay));
            return callAIWithRetry(retries - 1, delay * 2);
          }
          throw err;
        }
      };

      const response = await callAIWithRetry();

      const text = response.text || "";
      const targetMatch = text.match(/TARGET:\s*([^\n\r]+)/i);
      const targetId = targetMatch ? targetMatch[1].trim() : healthyAgentsData[0].id;

      setTasks(prev => prev.map(t => t.id === orphanedTask.id ? { ...t, assignedTo: targetId } : t));
      setAgents(prev => prev.map(a => {
        if (a.id === targetId) return { ...a, status: EntityStatus.BUSY };
        if (a.id === failedAgentId) return { ...a, status: EntityStatus.ERROR };
        return a;
      }));

    } catch (err) {
      console.error("OEOC AI Error:", err);
    } finally {
      processingRef.current.delete(orphanedTask.id);
      setIsAIThinking(false);
      setAiReasoning("");
    }
  }, [agents, globalEmergencyStop]);

  // Main Monitoring Sentinel
  useEffect(() => {
    if (!isNeverStopEnabled || globalEmergencyStop) return;

    const interval = setInterval(() => {
      const now = new Date().getTime();
      agents.forEach(agent => {
        const lastSyncTime = new Date(agent.metrics.lastSync).getTime();
        if ((now - lastSyncTime) / 1000 > 15 && agent.status !== EntityStatus.ERROR) {
          const task = tasks.find(t => t.assignedTo === agent.id);
          if (task) handleReassignment(task, agent.id, 'STALE');
        }
      });
    }, 5000);

    return () => clearInterval(interval);
  }, [agents, tasks, isNeverStopEnabled, globalEmergencyStop, handleReassignment]);

  // Progress simulation
  useEffect(() => {
    if (activeWorkflowProgress > 0 && activeWorkflowProgress < 100 && !globalEmergencyStop) {
      const t = setTimeout(() => {
        setActiveWorkflowProgress(prev => Math.min(100, prev + 1));
      }, 500);
      return () => clearTimeout(t);
    } else if (activeWorkflowProgress === 100) {
      setTimeout(() => setActiveWorkflowProgress(0), 3000);
    }
  }, [activeWorkflowProgress, globalEmergencyStop]);

  const triggerSwarmWorkflow = async () => {
    if (activeWorkflowProgress > 0) return;
    await fetch(`${API_BASE}/api/swarm/trigger`, { method: 'POST' });
  };

  const injectFault = async (agentId: string) => {
    await fetch(`${API_BASE}/api/agents/${agentId}/fault`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'HARDWARE_FAILURE', severity: 'high' })
    });
  };

  const recoverAgent = async (agentId: string) => {
    // For recovery, we just push a healthy heartbeat
    await fetch(`${API_BASE}/api/agents/${agentId}/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: EntityStatus.IDLE,
        metrics: { latency: 45, cpuUsage: 10, memoryUsage: 30, uptime: 0, lastSync: new Date().toISOString() }
      })
    });
  };

  const triggerCascadeFailure = () => {
    agents.filter(a => a.status === EntityStatus.BUSY).slice(0, 3).forEach(a => injectFault(a.id));
  };

  const triggerStressTest = () => {
    setAgents(prev => prev.map(a => ({ ...a, metrics: { ...a.metrics, latency: a.metrics.latency + 200 } })));
  };

  useEffect(() => {
    if (globalEmergencyStop) return setSentinelStatus('OFFLINE');
    setSentinelStatus('ACTIVE');
    const interval = setInterval(() => setSentinelHeartbeat(prev => prev + 1), 1000);
    return () => clearInterval(interval);
  }, [globalEmergencyStop]);

  const toggleEmergencyStop = () => updateSettings({ globalEmergencyStop: !globalEmergencyStop });
  const toggleNeverStop = (val: boolean) => updateSettings({ isNeverStopEnabled: val });

  return (
    <ResilienceContext.Provider value={{
      agents, tasks, events, isNeverStopEnabled, setIsNeverStopEnabled: toggleNeverStop,
      injectFault, recoverAgent, triggerCascadeFailure, triggerStressTest,
      globalEmergencyStop, toggleEmergencyStop, isAIThinking, aiReasoning,
      triggerSwarmWorkflow, activeWorkflowProgress,
      sentinelStatus, sentinelHeartbeat
    }}>
      {children}
    </ResilienceContext.Provider>
  );
};

export const useResilience = () => {
  const context = useContext(ResilienceContext);
  if (!context) throw new Error("useResilience must be used within ResilienceProvider");
  return context;
};
