import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import Hls from 'hls.js';
import { authFetch } from '../services/persistence';
import { 
  Loader2, AlertCircle, Maximize2, Camera, RefreshCcw, CameraOff, 
  Copy, Check, Wifi, WifiOff, Info, ExternalLink, ShieldCheck, Video
} from 'lucide-react';

interface CctvPlayerProps {
  url: string;
  name: string;
  location: string;
  isMuted?: boolean;
  onFullScreen?: () => void;
}

interface RtspDiagnostics {
  available: boolean;
  isPrivateIp?: boolean;
  diagnostic: string;
  error?: string;
  statusLine?: string;
  host?: string;
  port?: number;
}

export const CctvPlayer: React.FC<CctvPlayerProps> = ({ url, name, location, isMuted = true, onFullScreen }) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const [status, setStatus] = useState<'loading' | 'playing' | 'error'>('loading');
  const [retryKey, setRetryKey] = useState(0);
  const [copied, setCopied] = useState(false);
  const [rtspDiag, setRtspDiag] = useState<RtspDiagnostics | null>(null);
  const [isProbing, setIsProbing] = useState(false);

  const isRtsp = Boolean(url && url.startsWith('rtsp://'));

  // Detect YouTube video or live stream URLs
  const youtubeVideoId = useMemo(() => {
    if (!url) return null;
    const match = url.match(/(?:youtube\.com\/(?:live\/|watch\?v=|embed\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
    return match ? match[1] : null;
  }, [url]);

  const isYouTube = Boolean(youtubeVideoId);

  // Mask credentials for display
  const maskedUrl = useMemo(() => {
    if (!isRtsp) return url;
    return url.replace(/rtsp:\/\/([^:@]+):([^@]+)@/, 'rtsp://$1:••••••@');
  }, [url, isRtsp]);

  // Probe RTSP stream availability via server diagnostic endpoint
  const checkRtspStatus = useCallback(async () => {
    if (!isRtsp) return;
    setIsProbing(true);
    try {
      const res = await authFetch(`/api/camera/test?url=${encodeURIComponent(url)}`);
      if (res.ok) {
        const data = await res.json();
        setRtspDiag(data);
      } else {
        setRtspDiag({
          available: false,
          diagnostic: 'Diagnostic endpoint returned error.',
          isPrivateIp: true
        });
      }
    } catch {
      setRtspDiag({
        available: false,
        diagnostic: 'Network timeout probing camera IP.',
        isPrivateIp: true
      });
    } finally {
      setIsProbing(false);
    }
  }, [url, isRtsp]);

  const copyToClipboard = () => {
    navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  const initPlayer = useCallback(() => {
    if (isRtsp) {
      checkRtspStatus();
      return;
    }

    if (isYouTube) {
      setStatus('playing');
      return;
    }

    if (!videoRef.current) return;
    
    // Cleanup previous instance
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    setStatus('loading');

    if (Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: true,
        backBufferLength: 0,
        manifestLoadingMaxRetry: 10,
        levelLoadingMaxRetry: 10,
        manifestLoadingRetryDelay: 1000,
        levelLoadingRetryDelay: 1000,
      });
      
      hlsRef.current = hls;
      hls.loadSource(url);
      hls.attachMedia(videoRef.current);
      
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        videoRef.current?.play().catch(() => {
          console.log("Autoplay blocked, waiting for interaction");
        });
        setStatus('playing');
      });

      hls.on(Hls.Events.ERROR, (event, data) => {
        if (data.fatal) {
          switch (data.type) {
            case Hls.ErrorTypes.NETWORK_ERROR:
              console.error("Fatal network error encountered, trying to recover...", data.details, data.response);
              hls.startLoad();
              break;
            case Hls.ErrorTypes.MEDIA_ERROR:
              console.error("Fatal media error encountered, trying to recover...");
              hls.recoverMediaError();
              break;
            default:
              console.error('HLS Fatal Error:', data.type);
              setStatus('error');
              setTimeout(() => setRetryKey(prev => prev + 1), 5000);
              break;
          }
        }
      });
    } else if (videoRef.current.canPlayType('application/vnd.apple.mpegurl')) {
      // Native Safari support
      videoRef.current.src = url;
      videoRef.current.addEventListener('loadedmetadata', () => {
        videoRef.current?.play();
        setStatus('playing');
      });
      videoRef.current.addEventListener('error', () => setStatus('error'));
    }
  }, [url, isRtsp, checkRtspStatus]);

  useEffect(() => {
    initPlayer();
    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
      }
    };
  }, [initPlayer, retryKey]);

  return (
    <div className="relative w-full h-full bg-slate-950 rounded-2xl overflow-hidden group shadow-lg border border-slate-800 transition-all duration-300 hover:border-blue-500/50 flex flex-col justify-between">
      {/* Video Element for HLS / HTTP Streams */}
      {!isRtsp && !isYouTube && (
        <video
          ref={videoRef}
          className={`w-full h-full object-cover transition-opacity duration-700 ${status === 'playing' ? 'opacity-100' : 'opacity-0'}`}
          muted={isMuted}
          autoPlay
          playsInline
        />
      )}

      {/* YouTube Live Stream Player */}
      {isYouTube && youtubeVideoId && (
        <iframe
          key={`${youtubeVideoId}-${retryKey}`}
          src={`https://www.youtube-nocookie.com/embed/${youtubeVideoId}?autoplay=1&mute=${isMuted ? 1 : 0}&playsinline=1&rel=0&modestbranding=1&enablejsapi=1`}
          title={name}
          className="w-full h-full border-0 absolute inset-0 z-0"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          allowFullScreen
          onLoad={() => setStatus('playing')}
        />
      )}

      {/* RTSP Stream Status & Surveillance Hub */}
      {isRtsp && (
        <div className="absolute inset-0 flex flex-col items-center justify-center p-4 text-center z-10 bg-gradient-to-b from-slate-950/90 via-slate-900/90 to-slate-950/95 backdrop-blur-sm">
          <div className="w-11 h-11 rounded-2xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center mb-2 shadow-inner">
            <Video className="w-5 h-5 text-amber-400" />
          </div>

          <span className="text-[11px] font-black text-white uppercase tracking-wider mb-0.5">
            {name}
          </span>
          <span className="text-[9px] font-mono text-slate-400 bg-slate-800/80 px-2 py-0.5 rounded border border-slate-700/50 max-w-[90%] truncate mb-3">
            {maskedUrl}
          </span>

          {/* Diagnostic status pill */}
          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-800/90 border border-slate-700 text-[9px] font-bold mb-3 max-w-[95%]">
            {isProbing ? (
              <>
                <Loader2 className="w-3 h-3 text-blue-400 animate-spin" />
                <span className="text-blue-300 uppercase tracking-wider">Probing camera network...</span>
              </>
            ) : rtspDiag?.available ? (
              <>
                <div className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                <span className="text-emerald-400 uppercase tracking-wider">Feed Reachable (Port 554)</span>
              </>
            ) : (
              <>
                <WifiOff className="w-3 h-3 text-rose-400 shrink-0" />
                <span className="text-rose-300 truncate" title={rtspDiag?.diagnostic || 'Camera Unreachable'}>
                  {rtspDiag?.isPrivateIp ? 'LAN IP: 192.168.1.217 (Unreachable from Cloud)' : 'Camera Feed Unreachable'}
                </span>
              </>
            )}
          </div>

          {/* Browser Limitation Note */}
          <p className="text-[9px] leading-relaxed text-slate-400 max-w-[280px] mb-3">
            Web browsers cannot play raw RTSP streams directly. Route via an RTSP gateway (<code className="text-blue-300 font-mono">MediaMTX</code>) to stream in-browser, or open directly in VLC.
          </p>

          {/* Quick Actions */}
          <div className="flex items-center gap-2 pointer-events-auto">
            <button
              onClick={copyToClipboard}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[9px] font-black uppercase tracking-wider transition-all border ${
                copied 
                  ? 'bg-emerald-600 text-white border-emerald-500' 
                  : 'bg-blue-600 hover:bg-blue-500 text-white border-blue-500 shadow-md shadow-blue-900/30'
              }`}
              title="Copy full RTSP URL to test in VLC Player"
            >
              {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              {copied ? 'Copied URL!' : 'Copy RTSP for VLC'}
            </button>

            <button
              onClick={checkRtspStatus}
              disabled={isProbing}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-[9px] font-bold uppercase tracking-wider transition-all disabled:opacity-50"
              title="Re-check camera connectivity"
            >
              <RefreshCcw className={`w-3 h-3 ${isProbing ? 'animate-spin text-blue-400' : ''}`} />
              Test Link
            </button>
          </div>
        </div>
      )}

      {/* Surveillance HUD Top Overlay */}
      <div className="absolute top-0 inset-x-0 pointer-events-none flex justify-between items-start p-3 bg-gradient-to-b from-black/70 via-black/30 to-transparent z-20">
        <div className="flex flex-col gap-1">
          <span className="bg-slate-900/90 backdrop-blur-md px-2 py-1 rounded-md text-[9px] font-black text-white uppercase tracking-wider border border-white/10 flex items-center gap-1.5 shadow">
            <Camera className="w-3 h-3 text-blue-400" /> {name}
          </span>
          <span className="text-[8px] text-white/80 font-bold px-1 drop-shadow">{location}</span>
        </div>
        
        <div className="flex items-center gap-1.5">
          {isRtsp ? (
            <span className="bg-amber-500/20 border border-amber-500/40 text-amber-300 backdrop-blur-sm px-2 py-0.5 rounded text-[8px] font-black tracking-wider uppercase flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400"></span> RTSP
            </span>
          ) : (
            <div className="flex items-center gap-1.5 bg-rose-600/90 backdrop-blur-sm px-2 py-1 rounded-md text-[8px] font-black text-white tracking-widest uppercase animate-pulse shadow">
              <div className="w-1.5 h-1.5 bg-white rounded-full"></div> LIVE
            </div>
          )}
        </div>
      </div>

      {/* Surveillance HUD Bottom Controls */}
      <div className="absolute bottom-0 inset-x-0 flex justify-between items-end p-3 bg-gradient-to-t from-black/70 via-black/20 to-transparent opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity pointer-events-none z-20">
        <div className="text-[9px] font-mono text-white/70 bg-black/60 backdrop-blur-sm px-2 py-1 rounded border border-white/10 pointer-events-auto">
          {new Date().toLocaleTimeString()}
        </div>
        <div className="flex gap-2 pointer-events-auto">
          {isYouTube && (
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="p-1.5 bg-white/10 hover:bg-white/20 backdrop-blur-md rounded-md text-white transition-colors border border-white/10 flex items-center gap-1"
              title="Open stream on YouTube"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
          <button 
            onClick={isRtsp ? checkRtspStatus : () => setRetryKey(k => k + 1)}
            className="p-1.5 bg-white/10 hover:bg-white/20 backdrop-blur-md rounded-md text-white transition-colors border border-white/10"
            title="Refresh Stream"
          >
            <RefreshCcw className={`w-3.5 h-3.5 ${isProbing ? 'animate-spin' : ''}`} />
          </button>
          {onFullScreen && (
            <button 
              onClick={onFullScreen}
              className="p-1.5 bg-white/10 hover:bg-white/20 backdrop-blur-md rounded-md text-white transition-colors border border-white/10"
              title="Expand View"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Non-RTSP & Non-YouTube Loading / Error Overlays */}
      {!isRtsp && !isYouTube && status === 'loading' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-900/60 backdrop-blur-sm gap-3 z-10">
          <Loader2 className="w-6 h-6 text-blue-500 animate-spin" />
          <span className="text-[9px] font-black text-white uppercase tracking-widest">Connecting Stream...</span>
        </div>
      )}

      {!isRtsp && !isYouTube && status === 'error' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-900/90 backdrop-blur-md gap-3 p-4 text-center z-10">
          <div className="w-12 h-12 bg-rose-500/10 rounded-full flex items-center justify-center mb-1">
            <CameraOff className="w-6 h-6 text-rose-500" />
          </div>
          <div>
            <span className="block text-[10px] font-black text-white uppercase tracking-widest">Feed Interrupted</span>
            <span className="block text-[8px] text-slate-400 mt-1">Reconnecting in 5s...</span>
          </div>
          <button 
            onClick={() => setRetryKey(k => k + 1)}
            className="mt-2 text-[9px] font-black text-blue-400 uppercase tracking-widest hover:text-blue-300 underline underline-offset-4"
          >
            Retry Now
          </button>
        </div>
      )}

      {/* TV Scanlines Effect (Only on non-YouTube streams) */}
      {!isYouTube && (
        <div className="absolute inset-0 pointer-events-none bg-[linear-gradient(rgba(18,16,16,0)_50%,rgba(0,0,0,0.05)_50%),linear-gradient(90deg,rgba(255,0,0,0.01),rgba(0,255,0,0.005),rgba(0,0,255,0.01))] bg-[length:100%_3px,2px_100%] opacity-20 z-0"></div>
      )}
    </div>
  );
};