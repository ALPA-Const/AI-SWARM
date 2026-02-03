import React, { useState, useEffect } from 'react';
import { io } from 'socket.io-client';
import StatCard from '../components/StatCard';
import StatusBadge from '../components/StatusBadge';
import { Cpu, RefreshCcw, PowerOff, ShieldCheck, ShieldAlert, Activity, Heart, Terminal, Search, ArrowRight, Gauge, Database, Clock, AlertCircle } from 'lucide-react';
import { EntityStatus, Orchestrator } from '../types';

const API_BASE = 'http://localhost:3001';
const socket = io(API_BASE);

interface PollLog {
  id: string;
  timestamp: string;
  agentId: string;
  status: 'SUCCESS' | 'WARNING' | 'FAILURE';
  latency: number;
  endpoint: string;
  metrics: {
    cpu: string;
    ram: string;
    uptime: string;
    errorRate: string;
  };
}

const Orchestrators: React.FC = () => {
  const [orchestrators, setOrchestrators] = useState<Orchestrator[]>([]);

  useEffect(() => {
    const fetchData = async () => {
      const res = await fetch(`${API_BASE}/api/orchestrators`);
      const data = await res.json();
      setOrchestrators(data);
    };

    fetchData();

    socket.on('ORCHESTRATOR_LIVETICK', (payload) => {
      setOrchestrators(payload.orchestrators);
    });

    return () => {
      socket.off('ORCHESTRATOR_LIVETICK');
    };
  }, []);

  const handleRestart = async (id: string) => {
    await fetch(`${API_BASE}/api/orchestrators/${id}/restart`, { method: 'POST' });
  };

  const handleKill = async (id: string) => {
    await fetch(`${API_BASE}/api/orchestrators/${id}/kill`, { method: 'POST' });
  };

  const handleToggleScan = async (id: string, enabled: boolean) => {
    await fetch(`${API_BASE}/api/orchestrators/${id}/toggle-scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled })
    });
  };

  return (
    <div className="space-y-8 animate-in fade-in duration-500">
      <header className="flex justify-between items-end">
        <div>
          <h2 className="text-2xl font-bold text-white tracking-tight">Orchestrators</h2>
          <p className="text-slate-400 text-sm mt-1">Manage high-level brain instances and their proactive diagnostic polling loops.</p>
        </div>
        <div className="flex gap-2 text-[10px] font-black uppercase tracking-[0.2em] text-slate-500 bg-slate-900 px-4 py-2 rounded-xl border border-slate-800 shadow-inner">
          <span className="text-blue-500">Standard API Interface:</span> /api/v1/diagnostics
        </div>
      </header>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {orchestrators.map((orc) => (
          <div key={orc.id} className="bg-slate-900 border border-slate-800 rounded-3xl p-6 hover:border-slate-700 transition-all flex flex-col justify-between group shadow-xl relative overflow-hidden">
            <div className="absolute top-0 right-0 p-4 opacity-5 group-hover:opacity-10 transition-opacity pointer-events-none">
              <Cpu size={120} />
            </div>

            <div className="relative z-10">
              <div className="flex justify-between items-start mb-6">
                <div className="bg-blue-600/10 p-3 rounded-2xl border border-blue-500/20 text-blue-500 group-hover:scale-110 transition-transform shadow-lg">
                  <Cpu size={24} />
                </div>
                <div className="flex flex-col items-end gap-2">
                  <StatusBadge status={orc.status} />
                  {orc.autoRecoveryEnabled ? (
                    <span className="text-[9px] text-emerald-500 font-black uppercase tracking-widest flex items-center gap-1.5 bg-emerald-500/5 px-2.5 py-1 rounded-lg border border-emerald-500/20 shadow-sm">
                      <ShieldCheck size={10} /> Resilience Active
                    </span>
                  ) : (
                    <span className="text-[9px] text-slate-500 font-black uppercase tracking-widest flex items-center gap-1.5 bg-slate-800 px-2.5 py-1 rounded-lg border border-slate-700 shadow-sm">
                      <ShieldAlert size={10} /> Resilience Disabled
                    </span>
                  )}
                </div>
              </div>

              <h3 className="text-xl font-black text-white mb-1 uppercase tracking-tight">{orc.name}</h3>
              <p className="text-[10px] text-slate-500 font-mono mb-6 bg-slate-950/50 inline-block px-2 py-0.5 rounded border border-slate-800">{orc.id}</p>

              <div className="space-y-4">
                <div className="bg-slate-950/80 p-4 rounded-2xl border border-slate-800 shadow-inner">
                  <div className="flex justify-between items-center text-[10px] mb-4 font-black uppercase tracking-[0.2em]">
                    <span className="text-slate-500 flex items-center gap-2"><Activity size={12} className="text-blue-500" /> Endpoint Polling</span>
                    <span className="text-emerald-500 flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 bg-emerald-500 rounded-full animate-pulse"></span>
                      Active
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="bg-slate-900 p-3 rounded-xl border border-slate-800 hover:border-slate-700 transition-colors">
                      <span className="text-[9px] text-slate-500 uppercase font-black block mb-1.5 tracking-widest text-center">GET Calls</span>
                      <span className="text-sm font-mono text-white font-bold text-center block">{orc.apiCallsPerHour?.toLocaleString()} / hr</span>
                    </div>
                    <div className="bg-slate-900 p-3 rounded-xl border border-slate-800 hover:border-slate-700 transition-colors">
                      <span className="text-[9px] text-slate-500 uppercase font-black block mb-1.5 tracking-widest text-center">API Faults</span>
                      <span className="text-sm font-mono text-amber-500 font-bold text-center block">{orc.apiFaults}</span>
                    </div>
                  </div>
                  <div className="pt-2">
                    <div className="flex items-center justify-between p-3 bg-slate-950/30 rounded-xl border border-slate-800/50">
                      <span className="text-[10px] text-slate-400 uppercase tracking-widest font-black">Autonomous Mesh Scan</span>
                      <div
                        onClick={() => handleToggleScan(orc.id, !orc.autoRecoveryEnabled)}
                        className={`w-9 h-5 rounded-full relative transition-all cursor-pointer ${orc.autoRecoveryEnabled ? 'bg-blue-600 shadow-[0_0_10px_rgba(37,99,235,0.4)]' : 'bg-slate-700'}`}
                      >
                        <div className={`absolute top-1 w-3 h-3 bg-white rounded-full transition-all ${orc.autoRecoveryEnabled ? 'right-1' : 'left-1'}`} />
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="mt-8 flex gap-3 relative z-10">
                <button
                  onClick={() => handleRestart(orc.id)}
                  className="flex-1 bg-slate-800 hover:bg-slate-700 text-slate-200 py-3 rounded-xl text-[10px] font-black uppercase tracking-widest flex items-center justify-center gap-2 border border-slate-700 transition-all active:scale-95"
                >
                  <RefreshCcw size={14} /> RESTART POLLER
                </button>
                <button
                  onClick={() => handleKill(orc.id)}
                  className="flex-1 bg-red-600/10 hover:bg-red-600/20 text-red-500 py-3 rounded-xl text-[10px] font-black uppercase tracking-widest flex items-center justify-center gap-2 border border-red-500/20 transition-all active:scale-95"
                >
                  <PowerOff size={14} /> SYSTEM KILL
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

export default Orchestrators;
