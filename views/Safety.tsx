import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { Camera, Shield, Columns2, Monitor, ShieldAlert, X, Search, Radio, Settings, Plus, Trash2 } from 'lucide-react';
import { CctvPlayer } from '../components/CctvPlayer';
import { Camera as CameraType, UserRole } from '../types';
import { db } from '../services/persistence';
import { schoolService } from '../services/schoolService';
import { ToastType } from '../components/Toast';

interface SafetyProps {
  role?: UserRole;
  showToast?: (title: string, type: ToastType, description?: string) => void;
}

const DEFAULT_CAMERAS: CameraType[] = [
  {
    id: 'CAM-01',
    name: 'Classroom 1',
    location: 'Primary Wing • Room 101',
    streamUrl: 'https://youtube.com/live/cDwGRFgTkEE?feature=share',
    status: 'Online',
    type: 'Indoor'
  },
  {
    id: 'CAM-02',
    name: 'Classroom 2',
    location: 'Primary Wing • Room 102',
    streamUrl: 'https://youtube.com/live/ZZwQ9vcIBLs?feature=share',
    status: 'Online',
    type: 'Indoor'
  }
];

export const Safety: React.FC<SafetyProps> = ({ role, showToast }) => {
  const [cameras, setCameras] = useState<CameraType[]>(DEFAULT_CAMERAS);
  const [gridSize, setGridSize] = useState<1 | 2>(2);
  const [selectedCamId, setSelectedCamId] = useState<string | null>(null);
  const [fullScreenCam, setFullScreenCam] = useState<CameraType | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [newCam, setNewCam] = useState({ name: '', location: '', streamUrl: '', type: 'Indoor' as CameraType['type'] });

  const canManage = role === UserRole.ADMIN || role === UserRole.FOUNDER || role === UserRole.TRANSPORT;

  const loadCameras = useCallback(async () => {
    const saved = await db.getAll('cameras');
    if (saved && saved.length > 0) {
      setCameras(saved);
    }
  }, []);

  useEffect(() => { loadCameras(); }, [loadCameras]);

  const filteredCameras = useMemo(() =>
    cameras.filter(c => c.name.toLowerCase().includes(searchQuery.toLowerCase()) || c.location.toLowerCase().includes(searchQuery.toLowerCase())),
  [cameras, searchQuery]);

  const displayedCameras = useMemo(() => {
    if (selectedCamId) {
      return cameras.filter(c => c.id === selectedCamId);
    }
    return filteredCameras.slice(0, gridSize === 1 ? 1 : filteredCameras.length);
  }, [selectedCamId, filteredCameras, cameras, gridSize]);

  const handleAddCamera = async (e: React.FormEvent) => {
    e.preventDefault();
    const cam: CameraType = {
      id: `CAM-0${cameras.length + 1}-${Date.now().toString().slice(-3)}`,
      name: newCam.name.trim(),
      location: newCam.location.trim(),
      streamUrl: newCam.streamUrl.trim(),
      status: 'Online',
      type: newCam.type
    };
    try {
      const existing = await db.getAll('cameras');
      if (!existing || existing.length === 0) {
        for (const d of DEFAULT_CAMERAS) await db.create('cameras', d);
      }
      await db.create('cameras', cam);
      await loadCameras();
      setNewCam({ name: '', location: '', streamUrl: '', type: 'Indoor' });
      showToast?.('Camera Added', 'success', `${cam.name} added to monitoring deck.`);
    } catch (err: any) {
      showToast?.('Save Failed', 'error', err?.message || 'Could not save camera stream.');
    }
  };

  const handleDeleteCamera = async (id: string) => {
    try {
      await db.delete('cameras', id);
      setCameras(prev => prev.filter(c => c.id !== id));
      if (selectedCamId === id) setSelectedCamId(null);
      showToast?.('Camera Removed', 'info');
    } catch (err: any) {
      showToast?.('Delete Failed', 'error', err?.message || 'Could not remove camera stream.');
    }
  };

  const handleFlagEvent = async (cam: CameraType) => {
    await schoolService.broadcastNotice({
      title: `Security Alert: ${cam.name}`,
      content: `An event was flagged on ${cam.name} (${cam.location}) at ${new Date().toLocaleTimeString()}. Please review camera feed.`,
      priority: 'High',
      targetGroup: 'All',
      sender: 'Security Monitor'
    });
    showToast?.('Event Flagged', 'info', `Incident logged for ${cam.name}.`);
  };

  const handleCaptureStill = (cam: CameraType) => {
    showToast?.('Snapshot Recorded', 'success', `Timestamped frame logged for ${cam.name} (${new Date().toLocaleTimeString()}).`);
  };

  const gridClasses = {
    1: 'grid-cols-1 max-w-5xl mx-auto w-full',
    2: 'grid-cols-1 lg:grid-cols-2'
  };

  return (
    <div className="flex h-full bg-slate-50 overflow-hidden">
      <aside className="hidden xl:flex flex-col w-72 bg-white border-r border-slate-200 shrink-0">
        <div className="p-6 border-b border-slate-200 bg-white">
          <h3 className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-4">Device Manager</h3>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-300" />
            <input
              type="text"
              placeholder="Search cameras..."
              className="w-full pl-9 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm font-medium outline-none focus:border-blue-500 focus:bg-white transition-all"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-2 no-scrollbar bg-slate-50/30">
          <button
            onClick={() => { setSelectedCamId(null); setGridSize(2); }}
            className={`w-full flex items-center gap-3 p-3 rounded-xl transition-all border ${!selectedCamId && gridSize === 2 ? 'bg-blue-600 border-blue-600 text-white shadow-md' : 'bg-white border-slate-200 text-slate-700'}`}
          >
            <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${!selectedCamId && gridSize === 2 ? 'bg-white/20' : 'bg-slate-50'}`}>
              <Columns2 className="w-4 h-4" />
            </div>
            <div className="text-left min-w-0">
              <p className="text-sm font-semibold truncate">All Classrooms</p>
              <p className={`text-[9px] font-bold uppercase tracking-widest ${!selectedCamId && gridSize === 2 ? 'text-blue-100' : 'text-slate-400'}`}>Grid Monitor View</p>
            </div>
          </button>

          {filteredCameras.map((cam) => (
            <button
              key={cam.id}
              onClick={() => {
                if (selectedCamId === cam.id) {
                  setSelectedCamId(null);
                  setGridSize(2);
                } else {
                  setSelectedCamId(cam.id);
                  setGridSize(1);
                }
              }}
              className={`w-full flex items-center gap-3 p-3 rounded-xl transition-all border ${selectedCamId === cam.id ? 'bg-blue-600 border-blue-600 text-white shadow-md' : 'bg-white border-slate-200 text-slate-700'}`}
            >
              <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${selectedCamId === cam.id ? 'bg-white/20' : 'bg-slate-50'}`}>
                <Camera className="w-4 h-4" />
              </div>
              <div className="text-left min-w-0">
                <p className="text-sm font-semibold truncate">{cam.name}</p>
                <p className={`text-[9px] font-bold uppercase tracking-widest truncate ${selectedCamId === cam.id ? 'text-blue-100' : 'text-slate-400'}`}>{cam.location}</p>
              </div>
            </button>
          ))}
        </div>

        <div className="p-4 bg-white border-t border-slate-200">
          <div className="bg-emerald-50/70 p-3 rounded-xl border border-emerald-200 flex items-center gap-3">
            <div className="w-2.5 h-2.5 bg-emerald-500 rounded-full animate-pulse"></div>
            <div>
              <span className="text-[10px] font-bold text-emerald-800 uppercase tracking-widest block">{cameras.length} Live Feeds Active</span>
              <span className="text-[9px] text-emerald-600 font-medium">Real-time classroom security</span>
            </div>
          </div>
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0 p-4 md:p-6 bg-slate-50 overflow-y-auto">
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-4 shrink-0 bg-white border border-slate-200 rounded-2xl p-4 md:px-6 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl flex items-center justify-center bg-blue-50 border border-blue-100 shrink-0">
              <Shield className="w-5 h-5 text-blue-600" />
            </div>
            <div>
              <h2 className="text-lg md:text-xl font-bold text-slate-900 tracking-tight leading-tight">Classroom Cameras</h2>
              <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-0.5">Monitoring Junior Odyssey classroom feeds in real-time.</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 p-1.5 rounded-xl shadow-sm">
            <button
              onClick={() => { setSelectedCamId(cameras[0]?.id || null); setGridSize(1); }}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${gridSize === 1 && selectedCamId ? 'bg-slate-900 text-white shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}
            >
              <Monitor className="w-4 h-4" />
              <span className="hidden sm:inline">Single View</span>
            </button>
            <button
              onClick={() => { setSelectedCamId(null); setGridSize(2); }}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${gridSize === 2 && !selectedCamId ? 'bg-slate-900 text-white shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}
            >
              <Columns2 className="w-4 h-4" />
              <span className="hidden sm:inline">Dual View</span>
            </button>
            {canManage && (
              <>
                <div className="w-px h-5 bg-slate-200 mx-1"></div>
                <button
                  onClick={() => setShowSettingsModal(true)}
                  aria-label="Manage camera streams"
                  className="p-1.5 text-slate-500 hover:text-slate-800 hover:bg-white rounded-lg transition-all"
                >
                  <Settings className="w-4 h-4" />
                </button>
              </>
            )}
          </div>
        </div>

        {/* Mobile/Tablet Camera Selector Pills */}
        <div className="xl:hidden flex items-center gap-2 overflow-x-auto no-scrollbar mb-4 pb-1 shrink-0">
          <button
            onClick={() => { setSelectedCamId(null); setGridSize(2); }}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap ${!selectedCamId ? 'bg-blue-600 text-white' : 'bg-white border border-slate-200 text-slate-600'}`}
          >
            All Cameras ({cameras.length})
          </button>
          {cameras.map(cam => (
            <button
              key={cam.id}
              onClick={() => { setSelectedCamId(cam.id); setGridSize(1); }}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap ${selectedCamId === cam.id ? 'bg-blue-600 text-white' : 'bg-white border border-slate-200 text-slate-600'}`}
            >
              {cam.name}
            </button>
          ))}
        </div>

        <div className="mb-4 bg-blue-50/80 border border-blue-200 rounded-2xl p-3.5 px-5 flex items-center justify-between gap-3 text-slate-800 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-blue-100 border border-blue-200 flex items-center justify-center shrink-0">
              <Radio className="w-4 h-4 text-blue-600 animate-pulse" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-bold text-slate-900">Active Classroom Feeds:</span>
                <span className="text-[11px] font-bold bg-emerald-100 text-emerald-800 px-2.5 py-0.5 rounded-md border border-emerald-200">
                  {cameras.length} Streams Online
                </span>
              </div>
              <p className="text-[10px] text-slate-500 font-medium mt-0.5">Supports YouTube Live, HLS (.m3u8), and RTSP gateway feeds.</p>
            </div>
          </div>
        </div>

        <div className="flex-1 min-h-[320px] flex flex-col bg-white border border-slate-200 rounded-2xl p-4 shadow-sm overflow-hidden">
          <div className={`grid ${gridClasses[gridSize]} gap-4 h-full auto-rows-fr overflow-y-auto no-scrollbar items-stretch`}>
            {displayedCameras.map((cam) => (
              <div key={cam.id} className="relative w-full h-full min-h-[240px] aspect-video rounded-xl overflow-hidden border border-slate-200 bg-slate-950 group shadow-sm">
                <CctvPlayer
                  url={cam.streamUrl}
                  name={cam.name}
                  location={cam.location}
                  onFullScreen={() => setFullScreenCam(cam)}
                />
              </div>
            ))}
          </div>
        </div>
      </div>

      {fullScreenCam && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-[100] bg-slate-950/95 backdrop-blur-md flex flex-col p-4">
          <div className="flex justify-between items-center mb-4 px-2">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-blue-600 rounded-xl flex items-center justify-center text-white">
                <Monitor className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-lg md:text-xl font-bold text-white leading-tight">{fullScreenCam.name}</h3>
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-0.5">{fullScreenCam.location}</p>
              </div>
            </div>
            <button onClick={() => setFullScreenCam(null)} aria-label="Exit fullscreen" className="w-10 h-10 bg-white/10 text-white rounded-xl flex items-center justify-center">
              <X className="w-5 h-5" />
            </button>
          </div>
          <div className="flex-1 relative rounded-2xl overflow-hidden border border-white/10 bg-black">
            <CctvPlayer url={fullScreenCam.streamUrl} name={fullScreenCam.name} location={fullScreenCam.location} isMuted={false} />
          </div>
          <div className="mt-4 flex flex-wrap justify-between items-center gap-3 px-2">
            <div className="flex items-center gap-2 bg-white/5 px-3 py-1.5 rounded-lg border border-white/10">
              <div className="w-2 h-2 bg-emerald-500 rounded-full animate-pulse"></div>
              <span className="text-[10px] font-bold text-emerald-400 uppercase tracking-widest">Live Stream Active</span>
            </div>
            <div className="flex gap-2">
              <button onClick={() => handleFlagEvent(fullScreenCam)} className="px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white rounded-lg text-[10px] font-bold uppercase tracking-widest flex items-center gap-2">
                <ShieldAlert className="w-3.5 h-3.5" /> Flag Event
              </button>
              <button onClick={() => handleCaptureStill(fullScreenCam)} className="px-4 py-2 bg-white/10 hover:bg-white/20 text-white rounded-lg text-[10px] font-bold uppercase tracking-widest flex items-center gap-2">
                <Camera className="w-3.5 h-3.5" /> Capture Still
              </button>
            </div>
          </div>
        </div>
      )}

      {showSettingsModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4">
          <div className="bg-white rounded-3xl p-6 md:p-8 max-w-lg w-full shadow-2xl max-h-[85vh] flex flex-col">
            <div className="flex justify-between items-center mb-5">
              <h3 className="text-xl font-black text-slate-900">Manage Cameras</h3>
              <button onClick={() => setShowSettingsModal(false)} className="p-2 bg-slate-100 rounded-full"><X className="w-5 h-5" /></button>
            </div>
            <div className="space-y-2.5 overflow-y-auto mb-5 max-h-52">
              {cameras.map(cam => (
                <div key={cam.id} className="p-3 bg-slate-50 rounded-xl border border-slate-200 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-900 truncate">{cam.name}</p>
                    <p className="text-[10px] text-slate-500 truncate">{cam.streamUrl}</p>
                  </div>
                  <button onClick={() => handleDeleteCamera(cam.id)} aria-label={`Remove ${cam.name}`} className="p-2 text-rose-500 hover:bg-rose-50 rounded-lg shrink-0">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
            <form onSubmit={handleAddCamera} className="space-y-3 border-t border-slate-100 pt-4">
              <h4 className="text-xs font-black uppercase tracking-widest text-slate-400">Add New Stream</h4>
              <input required placeholder="Camera Name (e.g. Gate 1)" value={newCam.name} onChange={e => setNewCam({ ...newCam, name: e.target.value })} className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold" />
              <input required placeholder="Location (e.g. Main Entrance)" value={newCam.location} onChange={e => setNewCam({ ...newCam, location: e.target.value })} className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold" />
              <input required placeholder="Stream URL (YouTube Live / .m3u8 / rtsp://)" value={newCam.streamUrl} onChange={e => setNewCam({ ...newCam, streamUrl: e.target.value })} className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold" />
              <button type="submit" className="w-full bg-blue-600 text-white py-3 rounded-xl text-xs font-black uppercase tracking-widest flex items-center justify-center gap-2">
                <Plus className="w-4 h-4" /> Add Camera Feed
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
