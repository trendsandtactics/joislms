import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import Hls from 'hls.js';
import { authFetch } from '../services/persistence';
import {
  Loader2, Maximize2, Camera, RefreshCcw, CameraOff,
  Copy, Check, WifiOff, ExternalLink, Video, Volume2, VolumeX
} from 'lucide-react';

interface CctvPlayerProps {
  url: string;
  name: string;
  location: string;
  isMuted?: boolean;
  isFullscreen?: boolean;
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

export const CctvPlayer: React.FC<CctvPlayerProps> = ({
  url,
  name,
  location,
  isMuted = true,
  isFullscreen = false,
  onFullScreen
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const [status, setStatus] = useState<'loading' | 'playing' | 'error'>('loading');
  const [retryKey, setRetryKey] = useState(0);
  const [copied, setCopied] = useState(false);
  const [muted, setMuted] = useState(isMuted);
  const [rtspDiag, setRtspDiag] = useState<RtspDiagnostics | null>(null);
  const [isProbing, setIsProbing] = useState(false);
  const [clock, setClock] = useState(() => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));

  useEffect(() => {
    setMuted(isMuted);
  }, [isMuted]);

  useEffect(() => {
    const timer = setInterval(() => {
      setClock(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const isRtsp = Boolean(url && url.startsWith('rtsp://'));

  const youtubeVideoId = useMemo(() => {
    if (!url) return null;
    const match = url.match(/(?:youtube\.com\/(?:live\/|watch\?v=|embed\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
    return match ? match[1] : null;
  }, [url]);

  const isYouTube = Boolean(youtubeVideoId);

  const maskedUrl = useMemo(() => {
    if (!isRtsp) return url;
    return url.replace(/rtsp:\/\/([^:@]+):([^@]+)@/, 'rtsp://$1:••••••@');
  }, [url, isRtsp]);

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
        videoRef.current?.play().catch(() => {});
        setStatus('playing');
      });

      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (data.fatal) {
          switch (data.type) {
            case Hls.ErrorTypes.NETWORK_ERROR:
              hls.startLoad();
              break;
            case Hls.ErrorTypes.MEDIA_ERROR:
              hls.recoverMediaError();
              break;
            default:
              setStatus('error');
              setTimeout(() => setRetryKey(prev => prev + 1), 5000);
              break;
          }
        }
      });
    } else if (videoRef.current.canPlayType('application/vnd.apple.mpegurl')) {
      videoRef.current.src = url;
      videoRef.current.addEventListener('loadedmetadata', () => {
        videoRef.current?.play().catch(() => {});
        setStatus('playing');
      });
      videoRef.current.addEventListener('error', () => setStatus('error'));
    } else {
      videoRef.current.src = url;
      videoRef.current.addEventListener('canplay', () => setStatus('playing'));
      videoRef.current.addEventListener('error', () => setStatus('error'));
    }
  }, [url, isRtsp, isYouTube, checkRtspStatus]);

  useEffect(() => {
    initPlayer();
    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
      }
    };
  }, [initPlayer, retryKey]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.muted = muted;
    }
  }, [muted]);

  return (
    <div className={isFullscreen
      ? 'w-full h-full flex flex-col bg-black rounded-2xl overflow-hidden border border-white/10 shadow-2xl'
      : 'w-full h-full bg-slate-950 rounded-2xl overflow-hidden shadow-lg border border-slate-800 hover:border-blue-500/50 transition-all duration-300 flex flex-col'
    }>
      {/* Clean Surveillance Card Header (Unobstructed above the video frame) */}
      {!isFullscreen && (
        <div className="px-3.5 py-2.5 bg-slate-900 border-b border-slate-800/90 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-slate-800 border border-slate-700/80 flex items-center justify-center shrink-0">
              <Camera className="w-4 h-4 text-blue-400" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h3 className="text-xs sm:text-sm font-bold text-white truncate leading-tight">{name}</h3>
                {isRtsp ? (
                  <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[9px] font-black uppercase tracking-wider shrink-0">
                    RTSP
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[9px] font-black uppercase tracking-wider shrink-0">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    Live
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-400 font-medium truncate mt-0.5">{location}</p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {!isRtsp && (
              <button
                type="button"
                onClick={() => setMuted(m => !m)}
                aria-label={muted ? 'Unmute stream' : 'Mute stream'}
                title={muted ? 'Unmute audio' : 'Mute audio'}
                className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 transition-colors"
              >
                {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4 text-blue-400" />}
              </button>
            )}
            {isYouTube && (
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Open on YouTube"
                title="Open stream on YouTube"
                className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 transition-colors"
              >
                <ExternalLink className="w-4 h-4" />
              </a>
            )}
            <button
              type="button"
              onClick={isRtsp ? checkRtspStatus : () => setRetryKey(k => k + 1)}
              aria-label="Refresh stream"
              title="Refresh Stream"
              className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 transition-colors"
            >
              <RefreshCcw className={`w-4 h-4 ${isProbing ? 'animate-spin text-blue-400' : ''}`} />
            </button>
            {onFullScreen && (
              <button
                type="button"
                onClick={onFullScreen}
                aria-label="Expand camera view"
                title="Fullscreen View"
                className="p-2 rounded-lg bg-blue-600/20 text-blue-400 hover:bg-blue-600 hover:text-white border border-blue-500/30 transition-colors"
              >
                <Maximize2 className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Full-Bleed Video Output */}
      <div className={`relative w-full flex-1 bg-black overflow-hidden ${isFullscreen ? 'min-h-0' : 'min-h-[240px] sm:min-h-[300px]'}`}>
        {!isRtsp && !isYouTube && (
          <video
            ref={videoRef}
            className={`w-full h-full object-cover bg-black transition-opacity duration-500 ${status === 'playing' ? 'opacity-100' : 'opacity-0'}`}
            muted={muted}
            autoPlay
            playsInline
            controls={isFullscreen}
          />
        )}

        {isYouTube && youtubeVideoId && (
          <iframe
            key={`${youtubeVideoId}-${retryKey}-${muted ? 'm' : 'u'}`}
            src={`https://www.youtube-nocookie.com/embed/${youtubeVideoId}?autoplay=1&mute=${muted ? 1 : 0}&playsinline=1&controls=1&fs=1&rel=0&modestbranding=1&enablejsapi=1`}
            title={name}
            className="w-full h-full border-0 absolute inset-0"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowFullScreen
            onLoad={() => setStatus('playing')}
          />
        )}

        {isRtsp && (
          <div className="absolute inset-0 flex flex-col items-center justify-center p-4 sm:p-6 text-center bg-gradient-to-b from-slate-900 via-slate-950 to-slate-950">
            <div className="w-11 h-11 rounded-2xl bg-amber-500/10 border border-amber-500/25 flex items-center justify-center mb-2.5">
              <Video className="w-5 h-5 text-amber-400" />
            </div>
            <span className="text-xs font-bold text-white mb-1">{name}</span>
            <span className="text-[10px] font-mono text-slate-400 bg-slate-900 px-2.5 py-1 rounded-md border border-slate-800 max-w-[90%] truncate mb-3">
              {maskedUrl}
            </span>

            <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-900 border border-slate-800 text-[10px] font-bold mb-3 max-w-[95%]">
              {isProbing ? (
                <>
                  <Loader2 className="w-3 h-3 text-blue-400 animate-spin" />
                  <span className="text-blue-300">Probing camera network...</span>
                </>
              ) : rtspDiag?.available ? (
                <>
                  <div className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                  <span className="text-emerald-400">Feed Reachable (Port {rtspDiag.port || 554})</span>
                </>
              ) : (
                <>
                  <WifiOff className="w-3 h-3 text-rose-400 shrink-0" />
                  <span className="text-rose-300 truncate" title={rtspDiag?.diagnostic || 'Camera Unreachable'}>
                    {rtspDiag?.isPrivateIp
                      ? `Private LAN IP${rtspDiag?.host ? ` (${rtspDiag.host})` : ''} — requires RTSP gateway`
                      : (rtspDiag?.diagnostic || 'Camera Feed Unreachable')}
                  </span>
                </>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={copyToClipboard}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[10px] font-bold uppercase tracking-wider transition-all border ${
                  copied
                    ? 'bg-emerald-600 text-white border-emerald-500'
                    : 'bg-blue-600 hover:bg-blue-500 text-white border-blue-500'
                }`}
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied!' : 'Copy RTSP URL'}
              </button>
              <button
                type="button"
                onClick={checkRtspStatus}
                disabled={isProbing}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-[10px] font-bold uppercase tracking-wider transition-all disabled:opacity-50"
              >
                <RefreshCcw className={`w-3.5 h-3.5 ${isProbing ? 'animate-spin text-blue-400' : ''}`} />
                Test
              </button>
            </div>
          </div>
        )}

        {!isRtsp && !isYouTube && status === 'loading' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/80 backdrop-blur-sm gap-2.5 z-10">
            <Loader2 className="w-7 h-7 text-blue-500 animate-spin" />
            <span className="text-[11px] font-bold text-slate-200 uppercase tracking-widest">Connecting Stream...</span>
          </div>
        )}

        {!isRtsp && !isYouTube && status === 'error' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/90 backdrop-blur-md gap-3 p-4 text-center z-10">
            <div className="w-12 h-12 bg-rose-500/10 border border-rose-500/20 rounded-full flex items-center justify-center">
              <CameraOff className="w-6 h-6 text-rose-400" />
            </div>
            <div>
              <span className="block text-xs font-bold text-white">Feed Interrupted</span>
              <span className="block text-[11px] text-slate-400 mt-0.5">Attempting reconnect in 5 seconds...</span>
            </div>
            <button
              type="button"
              onClick={() => setRetryKey(k => k + 1)}
              className="px-3.5 py-1.5 rounded-lg bg-blue-600 text-white text-[11px] font-bold hover:bg-blue-500 transition-colors"
            >
              Retry Now
            </button>
          </div>
        )}
      </div>

      {/* Subtle Footer Bar */}
      {!isFullscreen && (
        <div className="px-3.5 py-2 bg-slate-900/95 border-t border-slate-800/80 flex items-center justify-between text-[11px] text-slate-400">
          <span className="font-semibold flex items-center gap-1.5">
            <span className={`w-1.5 h-1.5 rounded-full ${isRtsp ? 'bg-amber-400' : 'bg-emerald-400'}`} />
            {isYouTube ? 'YouTube Live Stream' : isRtsp ? 'RTSP Camera' : 'HLS Live Feed'}
          </span>
          <span className="font-mono text-slate-400">{clock}</span>
        </div>
      )}
    </div>
  );
};