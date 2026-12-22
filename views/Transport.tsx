import React, { useState, useEffect, useCallback } from 'react';
import { Bus, Phone, Navigation, AlertTriangle, Send, Loader2, X, MapPin, Plus, Users } from 'lucide-react';
import { schoolService } from '../services/schoolService';
import { db } from '../services/persistence';
import { UserRole, BusRoute, Student } from '../types';
import { ToastType } from '../components/Toast';
import { isValidIndianPhone } from '../services/validation';

interface TransportProps {
  role?: UserRole;
  showToast?: (title: string, type: ToastType, description?: string) => void;
}

const DEFAULT_BUSES: BusRoute[] = [
  {
    id: 'BUS-01',
    route: 'North Road (OMR - Siruseri)',
    driver: 'Mike T.',
    driverPhone: '+91 98400 11223',
    status: 'Moving',
    speed: 45,
    nextStop: 'Maple St',
    progress: 30,
    stops: ['Main Campus', 'Maple St', 'SIPCOT Gate', 'Navalur Junction']
  },
  {
    id: 'BUS-02',
    route: 'South Road (Kelambakkam)',
    driver: 'Sarah J.',
    driverPhone: '+91 98400 44556',
    status: 'Stopped',
    speed: 0,
    nextStop: 'Oak Ave',
    progress: 65,
    stops: ['Main Campus', 'Pudupakkam', 'Oak Ave', 'Kelambakkam']
  },
  {
    id: 'BUS-03',
    route: 'East Road (Sholinganallur)',
    driver: 'John D.',
    driverPhone: '+91 98400 77889',
    status: 'Traffic',
    speed: 14,
    nextStop: 'Pine Ln',
    progress: 85,
    stops: ['Main Campus', 'Semmancheri', 'Pine Ln', 'Sholinganallur']
  }
];

export const Transport: React.FC<TransportProps> = ({ role, showToast }) => {
  const [buses, setBuses] = useState<BusRoute[]>(DEFAULT_BUSES);
  const [students, setStudents] = useState<Student[]>([]);
  const [selectedBusId, setSelectedBusId] = useState<string>('BUS-01');
  const [showAlertModal, setShowAlertModal] = useState(false);
  const [showRoadListModal, setShowRoadListModal] = useState(false);
  const [showAddBusModal, setShowAddBusModal] = useState(false);
  const [selectedBusForAlert, setSelectedBusForAlert] = useState<string | null>('BUS-01');
  const [isSendingAlert, setIsSendingAlert] = useState(false);
  const [newBus, setNewBus] = useState({ id: '', route: '', driver: '', driverPhone: '', stopsText: '' });

  const canManage = role === UserRole.ADMIN || role === UserRole.FOUNDER || role === UserRole.TRANSPORT;

  const loadTransport = useCallback(async () => {
    const [savedBuses, allStudents] = await Promise.all([
      db.getAll('buses'),
      db.getAll('students')
    ]);
    if (savedBuses && savedBuses.length > 0) {
      setBuses(savedBuses);
      setSelectedBusId(savedBuses[0].id);
    }
    setStudents(allStudents || []);
  }, []);

  useEffect(() => {
    loadTransport();
    const handleRealtime = (e: Event) => {
      const col = (e as CustomEvent)?.detail?.payload?.collection;
      if (col === 'buses' || col === 'students') {
        loadTransport();
      }
    };
    window.addEventListener('jois:realtime', handleRealtime);
    return () => window.removeEventListener('jois:realtime', handleRealtime);
  }, [loadTransport]);

  useEffect(() => {
    const interval = setInterval(() => {
      setBuses(prev => prev.map(bus => ({
        ...bus,
        progress: bus.status === 'Stopped' ? bus.progress : (bus.progress >= 100 ? 5 : bus.progress + (bus.speed > 0 ? 0.5 : 0)),
        speed: bus.status === 'Traffic' ? Math.max(8, Math.round(12 + Math.random() * 6)) : bus.status === 'Stopped' ? 0 : bus.speed
      })));
    }, 1000);
    return () => clearInterval(interval);
  }, []);

  const handleSendAlert = async (e: React.FormEvent) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget as HTMLFormElement);
    const reason = formData.get('reason') as string;

    setIsSendingAlert(true);
    try {
      await schoolService.sendBroadcast(
        'TRN-001',
        'Bus Hub',
        UserRole.TRANSPORT,
        `BUS NEWS [${selectedBusForAlert}]: Bus will be 15-20 mins late because of ${reason}. Please wait at the stop.`,
        'High'
      );
      setShowAlertModal(false);
      showToast?.('Message Sent', 'success', 'Parents on this road have been notified about the delay.');
    } catch {
      showToast?.('Failed to send', 'error', 'System could not send the message.');
    } finally {
      setIsSendingAlert(false);
    }
  };

  const handleCycleBusStatus = async (bus: BusRoute) => {
    if (!canManage) return;
    const order: Array<BusRoute['status']> = ['Moving', 'Traffic', 'Stopped'];
    const nextStatus = order[(order.indexOf(bus.status) + 1) % order.length];
    const nextSpeed = nextStatus === 'Moving' ? 40 : nextStatus === 'Traffic' ? 12 : 0;
    const updated = { ...bus, status: nextStatus, speed: nextSpeed };
    setBuses(prev => prev.map(b => b.id === bus.id ? updated : b));
    await db.create('buses', updated);
    showToast?.(`${bus.id} Status Updated`, 'info', `Now marked as ${nextStatus}`);
  };

  const handleAddRoute = async (e: React.FormEvent) => {
    e.preventDefault();
    const digitsPhone = newBus.driverPhone.replace(/\s+/g, '').replace(/^\+91/, '');
    if (!newBus.id.trim() || !newBus.route.trim() || !newBus.driver.trim() || !newBus.stopsText.trim()) {
      showToast?.('Missing Fields', 'error', 'Please complete all bus route fields.');
      return;
    }
    if (!isValidIndianPhone(digitsPhone)) {
      showToast?.('Invalid Phone Number', 'error', 'Driver phone must be exactly 10 digits.');
      return;
    }
    const entry: BusRoute = {
      id: newBus.id.trim(),
      route: newBus.route.trim(),
      driver: newBus.driver.trim(),
      driverPhone: digitsPhone,
      status: 'Moving',
      speed: 35,
      nextStop: newBus.stopsText.split(',')[0]?.trim() || 'Campus Gate',
      progress: 20,
      stops: newBus.stopsText.split(',').map(s => s.trim()).filter(Boolean)
    };
    await db.create('buses', entry);
    setBuses(prev => [...prev, entry]);
    setShowAddBusModal(false);
    setNewBus({ id: '', route: '', driver: '', driverPhone: '', stopsText: '' });
    showToast?.('Route Added', 'success', `${entry.id} • ${entry.route}`);
  };

  const selectedBus = buses.find(b => b.id === selectedBusId) || buses[0];

  return (
    <div className="p-4 md:p-8 pb-24 w-full max-w-7xl mx-auto flex flex-col gap-6">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h2 className="text-2xl md:text-3xl font-black text-slate-900 tracking-tight">Bus Tracking</h2>
          <p className="text-slate-500 text-sm font-medium mt-1">Monitor live school fleet routes, stops, and delays.</p>
        </div>
        <div className="flex flex-wrap gap-2.5 w-full md:w-auto">
          <button
            onClick={() => setShowRoadListModal(true)}
            className="flex-1 md:flex-none bg-white border-2 border-slate-200 px-5 py-3 rounded-2xl text-xs font-black uppercase tracking-widest text-slate-700 hover:border-blue-300 transition-all flex items-center justify-center gap-2"
          >
            <MapPin className="w-4 h-4 text-blue-600" /> Road List
          </button>
          {canManage && (
            <button
              onClick={() => setShowAddBusModal(true)}
              className="flex-1 md:flex-none bg-slate-900 text-white px-5 py-3 rounded-2xl text-xs font-black uppercase tracking-widest hover:bg-black flex items-center gap-2 justify-center transition-all"
            >
              <Plus className="w-4 h-4" /> Add Route
            </button>
          )}
          <button
            onClick={() => setShowAlertModal(true)}
            className="flex-1 md:flex-none bg-rose-500 text-white px-5 py-3 rounded-2xl text-xs font-black uppercase tracking-widest hover:bg-rose-600 shadow-lg flex items-center gap-2 justify-center transition-all active:scale-95"
          >
            <AlertTriangle className="w-4 h-4" /> Send News
          </button>
        </div>
      </div>

      <div className="flex flex-col-reverse lg:flex-row gap-5 lg:gap-6 items-start">
        <div className="w-full lg:w-96 space-y-3.5 shrink-0">
          {buses.map((bus) => {
            const isActive = bus.id === selectedBus?.id;
            return (
              <div
                key={bus.id}
                onClick={() => setSelectedBusId(bus.id)}
                className={`bg-white p-5 rounded-[2rem] border-2 transition-all cursor-pointer group ${isActive ? 'border-blue-500 shadow-lg' : 'border-slate-100 shadow-sm hover:border-blue-200'}`}
              >
                <div className="flex justify-between items-start mb-5">
                  <div className="flex items-center gap-3.5">
                    <div className={`w-12 h-12 rounded-2xl flex items-center justify-center shadow-sm ${bus.status === 'Moving' ? 'bg-emerald-50 text-emerald-600' : bus.status === 'Traffic' ? 'bg-amber-50 text-amber-600' : 'bg-slate-100 text-slate-500'}`}>
                      <Bus className="w-6 h-6" />
                    </div>
                    <div>
                      <h4 className="font-black text-slate-800 text-lg">{bus.id}</h4>
                      <p className="text-[10px] text-slate-400 font-black uppercase tracking-widest">{bus.route}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); handleCycleBusStatus(bus); }}
                    title={canManage ? 'Click to toggle status' : bus.status}
                    className={`text-[10px] font-black uppercase tracking-widest px-3 py-1.5 rounded-full ${bus.status === 'Moving' ? 'bg-emerald-500 text-white' : bus.status === 'Traffic' ? 'bg-amber-400 text-slate-900' : 'bg-slate-200 text-slate-600'}`}
                  >
                    {bus.status}
                  </button>
                </div>

                <div className="space-y-3">
                  <div className="flex justify-between text-xs font-bold">
                    <span className="text-slate-400 uppercase tracking-tight">Next Stop: <strong className="text-slate-700">{bus.nextStop}</strong></span>
                    <span className="text-blue-600">{Math.floor(bus.speed)} km/h</span>
                  </div>
                  <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden">
                    <div className="bg-blue-600 h-2 rounded-full transition-all duration-1000" style={{ width: `${bus.progress}%` }} />
                  </div>
                  <div className="flex justify-between items-center pt-3 border-t border-slate-100 mt-3">
                    <div className="flex items-center gap-2.5">
                      <div className="w-8 h-8 bg-slate-100 rounded-xl flex items-center justify-center font-black text-slate-600 text-[10px] border border-slate-200">
                        {bus.driver.charAt(0)}
                      </div>
                      <div>
                        <span className="text-xs font-bold text-slate-700 block">{bus.driver}</span>
                        <span className="text-[10px] text-slate-400">{bus.driverPhone}</span>
                      </div>
                    </div>
                    <a
                      href={`tel:${bus.driverPhone.replace(/\s+/g, '')}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        showToast?.(`Calling ${bus.driver}`, 'info', bus.driverPhone);
                      }}
                      aria-label={`Call driver ${bus.driver}`}
                      className="w-9 h-9 bg-blue-50 text-blue-600 rounded-xl flex items-center justify-center hover:bg-blue-100 transition-all shadow-sm"
                    >
                      <Phone className="w-4 h-4" />
                    </a>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="w-full flex-1 bg-slate-100 rounded-[2rem] lg:rounded-[2.5rem] border-4 border-white shadow-xl relative overflow-hidden h-[320px] sm:h-[400px] lg:h-[540px] touch-pan-y lg:sticky lg:top-4">
          <div className="absolute inset-0 opacity-20" style={{ backgroundImage: 'radial-gradient(#3b82f6 1.5px, transparent 1.5px)', backgroundSize: '30px 30px' }}></div>

          <svg className="absolute inset-0 w-full h-full pointer-events-none">
            <path d="M 80 120 Q 280 250 480 120 T 880 380" stroke="#fff" strokeWidth="36" fill="none" className="opacity-50" />
            <path d="M 160 520 Q 380 360 580 450 T 880 280" stroke="#fff" strokeWidth="36" fill="none" className="opacity-50" />
            <path d="M 80 120 Q 280 250 480 120 T 880 380" stroke="#3b82f6" strokeWidth="4" strokeDasharray="10 10" fill="none" />
          </svg>

          {buses.map((bus, idx) => {
            const isSelected = bus.id === selectedBus?.id;
            return (
              <button
                key={bus.id}
                type="button"
                onClick={() => setSelectedBusId(bus.id)}
                className="absolute transition-all duration-1000 ease-linear flex flex-col items-center"
                style={{
                  top: `${Math.min(82, Math.max(12, 22 + idx * 20 + Math.sin(bus.progress / 10) * 10))}%`,
                  left: `${Math.min(85, Math.max(8, bus.progress))}%`
                }}
              >
                <div className={`w-10 h-10 rounded-2xl shadow-xl flex items-center justify-center border-4 transition-transform ${isSelected ? 'scale-125 border-blue-600' : 'border-white'} ${bus.status === 'Moving' ? 'bg-emerald-500' : bus.status === 'Traffic' ? 'bg-amber-400' : 'bg-slate-400'}`}>
                  <Bus className={`w-5 h-5 ${bus.status === 'Traffic' ? 'text-slate-900' : 'text-white'}`} />
                </div>
                <div className="bg-white/95 backdrop-blur px-2.5 py-1 rounded-xl shadow-md border border-slate-100 text-[9px] font-black uppercase tracking-widest mt-1.5 whitespace-nowrap text-slate-700">
                  {bus.id} • {Math.floor(bus.speed)} KMH
                </div>
              </button>
            );
          })}

          {selectedBus && (
            <div className="absolute bottom-4 left-4 right-4 sm:left-auto sm:top-5 sm:bottom-auto sm:right-5 bg-white/95 backdrop-blur-xl p-5 rounded-3xl shadow-2xl border border-slate-100 sm:max-w-xs">
              <div className="flex items-center gap-3 mb-3">
                <div className="w-9 h-9 bg-blue-600 rounded-xl flex items-center justify-center text-white">
                  <Navigation className="w-4 h-4" />
                </div>
                <div>
                  <span className="text-xs font-black text-slate-900 uppercase tracking-widest block">{selectedBus.id} Live Route</span>
                  <span className="text-[10px] font-semibold text-slate-400">{selectedBus.route}</span>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5 mt-2">
                {(selectedBus.stops || []).map((st, i) => (
                  <span key={i} className={`text-[10px] font-bold px-2.5 py-1 rounded-lg ${st === selectedBus.nextStop ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600'}`}>
                    {st}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Road List Modal */}
      {showRoadListModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-md p-4">
          <div className="bg-white rounded-3xl p-6 md:p-8 max-w-2xl w-full shadow-2xl max-h-[85vh] flex flex-col">
            <div className="flex justify-between items-center mb-6">
              <div>
                <h3 className="text-xl font-black text-slate-900">School Bus Routes & Stops</h3>
                <p className="text-xs font-medium text-slate-500">All scheduled pickup and drop-off corridors</p>
              </div>
              <button onClick={() => setShowRoadListModal(false)} aria-label="Close road list" className="w-10 h-10 bg-slate-100 text-slate-500 rounded-full flex items-center justify-center"><X className="w-5 h-5" /></button>
            </div>
            <div className="flex-1 overflow-y-auto space-y-4">
              {buses.map(bus => {
                const riders = students.filter(s => s.busRoute && (s.busRoute.includes(bus.id) || s.busRoute.toLowerCase().includes(bus.route.split(' ')[0].toLowerCase())));
                return (
                  <div key={bus.id} className="p-5 rounded-2xl border border-slate-200 bg-slate-50/50 space-y-3">
                    <div className="flex justify-between items-center">
                      <div>
                        <h4 className="font-black text-slate-900">{bus.id} — {bus.route}</h4>
                        <p className="text-xs text-slate-500">Driver: {bus.driver} ({bus.driverPhone})</p>
                      </div>
                      <span className="text-xs font-bold text-blue-600 flex items-center gap-1"><Users className="w-3.5 h-3.5" /> {riders.length} riders</span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {(bus.stops || []).map((stop, idx) => (
                        <span key={idx} className="px-3 py-1 bg-white border border-slate-200 rounded-lg text-xs font-semibold text-slate-700">
                          {idx + 1}. {stop}
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Add Route Modal */}
      {showAddBusModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-md p-4">
          <div className="bg-white rounded-3xl p-6 md:p-8 max-w-md w-full shadow-2xl">
            <div className="flex justify-between items-center mb-6">
              <h3 className="text-xl font-black text-slate-900">Add Bus Route</h3>
              <button onClick={() => setShowAddBusModal(false)} className="w-10 h-10 bg-slate-100 text-slate-500 rounded-full flex items-center justify-center"><X className="w-5 h-5" /></button>
            </div>
            <form onSubmit={handleAddRoute} className="space-y-4">
              <input required placeholder="Bus ID (e.g. BUS-04)" value={newBus.id} onChange={e => setNewBus({ ...newBus, id: e.target.value })} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold" />
              <input required placeholder="Route Name (e.g. West Road)" value={newBus.route} onChange={e => setNewBus({ ...newBus, route: e.target.value })} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold" />
              <input required placeholder="Driver Name" value={newBus.driver} onChange={e => setNewBus({ ...newBus, driver: e.target.value })} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold" />
              <input required type="tel" inputMode="numeric" maxLength={10} minLength={10} placeholder="Driver Phone (10 digits)" value={newBus.driverPhone} onChange={e => setNewBus({ ...newBus, driverPhone: e.target.value.replace(/\D/g, '').slice(0, 10) })} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold" />
              <input required placeholder="Stops (comma separated)" value={newBus.stopsText} onChange={e => setNewBus({ ...newBus, stopsText: e.target.value })} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold" />
              <button type="submit" className="w-full bg-blue-600 text-white py-3.5 rounded-xl font-black uppercase tracking-widest text-xs">Save Bus Route</button>
            </form>
          </div>
        </div>
      )}

      {/* Alert Modal */}
      {showAlertModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-md p-4">
          <div className="bg-white rounded-3xl p-6 md:p-8 max-w-lg w-full shadow-2xl relative">
            <div className="flex justify-between items-center mb-6">
              <h3 className="text-2xl font-black text-slate-900">Send Bus News</h3>
              <button onClick={() => setShowAlertModal(false)} className="w-10 h-10 bg-slate-50 text-slate-400 hover:text-slate-600 rounded-full flex items-center justify-center"><X className="w-5 h-5" /></button>
            </div>
            <form onSubmit={handleSendAlert} className="space-y-5">
              <div className="space-y-2">
                <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest">Choose Bus</label>
                <div className="grid grid-cols-3 gap-2">
                  {buses.map(b => (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => setSelectedBusForAlert(b.id)}
                      className={`px-3 py-3 rounded-xl text-[10px] font-black uppercase tracking-widest border-2 transition-all ${selectedBusForAlert === b.id ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-500 border-slate-100'}`}
                    >
                      {b.id}
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-2">
                <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest">Reason</label>
                <select name="reason" className="w-full px-5 py-3.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none">
                  <option value="Traffic">Traffic</option>
                  <option value="Breakdown">Bus Maintenance</option>
                  <option value="Weather">Bad Weather</option>
                  <option value="Event">Road Diversion</option>
                </select>
              </div>
              <button type="submit" disabled={!selectedBusForAlert || isSendingAlert} className="w-full bg-blue-600 text-white py-4 rounded-2xl font-black uppercase tracking-widest hover:bg-blue-700 flex items-center justify-center gap-2 disabled:opacity-50">
                {isSendingAlert ? <Loader2 className="w-5 h-5 animate-spin" /> : <><Send className="w-4 h-4" /> Send Broadcast</>}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
