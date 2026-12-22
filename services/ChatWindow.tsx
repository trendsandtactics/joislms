import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  Send, Paperclip, X, FileText, Loader2, ArrowLeft, Lock, Download,
  Eye, Check, CheckCheck, CornerUpLeft, Smile, Search
} from 'lucide-react';
import { schoolService } from '../services/schoolService';
import { Attachment, ChatMessage, UserRole } from '../types';
import { ToastType } from '../components/Toast';

interface ChatWindowProps {
  currentUser: { id: string; name: string; role: UserRole };
  recipient: { id: string; name: string; role: UserRole; image?: string };
  onClose?: () => void;
  onMessageSent?: () => void;
  showToast?: (title: string, type?: ToastType, description?: string) => void;
}

const MAX_CHAT_FILE_BYTES = 5 * 1024 * 1024;
const ALLOWED_CHAT_MIMES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'text/plain',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
]);

const QUICK_EMOJIS = ['👍', '🙏', '✅', '🎉', '📄', '📚', '😊', '👏', '❤️', '⏰'];

function dataUrlToBlob(dataUrl: string): Blob | null {
  try {
    const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
    if (!match) return null;
    const mime = match[1];
    const bin = atob(match[2]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  } catch {
    return null;
  }
}

function getDateBadgeLabel(iso?: string): string {
  if (!iso) return 'Today';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return 'Today';
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function parseReplyEnvelope(rawText: string): { reply?: { name: string; text: string }; body: string } {
  if (rawText && rawText.startsWith('__REPLY__:')) {
    const splitIdx = rawText.indexOf('::');
    if (splitIdx !== -1) {
      try {
        const meta = JSON.parse(rawText.slice('__REPLY__:'.length, splitIdx));
        return { reply: meta, body: rawText.slice(splitIdx + 2) };
      } catch {}
    }
  }
  return { body: rawText };
}

export const ChatWindow: React.FC<ChatWindowProps> = ({ currentUser, recipient, onClose, onMessageSent, showToast }) => {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<Attachment[]>([]);
  const [replyingTo, setReplyingTo] = useState<{ name: string; text: string } | null>(null);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [showSearchBar, setShowSearchBar] = useState(false);
  const [inChatSearch, setInChatSearch] = useState('');
  const [isUploading, setIsUploading] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(true);
  const [previewPdf, setPreviewPdf] = useState<{ name: string; blobUrl: string } | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pdfInputRef = useRef<HTMLInputElement>(null);

  const threadId = [currentUser.id, recipient.id].sort().join(':');

  const scrollToBottom = () => {
    setTimeout(() => {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, 80);
  };

  const loadMessages = useCallback(async (isInitial = false) => {
    if (isInitial) {
      setLoadingMessages(true);
    }
    try {
      const msgs = await schoolService.getMessagesForThread(currentUser.id, recipient.id);
      const hasUnreadIncoming = msgs.some(m => m.senderId === recipient.id && m.receiverId === currentUser.id && !m.isRead);
      setMessages(
        hasUnreadIncoming
          ? msgs.map(m => (m.senderId === recipient.id && m.receiverId === currentUser.id ? { ...m, isRead: true } : m))
          : msgs
      );
      if (hasUnreadIncoming) {
        await schoolService.markThreadAsRead(currentUser.id, recipient.id);
        onMessageSent?.();
      }
    } finally {
      if (isInitial) {
        setLoadingMessages(false);
      }
    }
  }, [currentUser.id, recipient.id, onMessageSent]);

  useEffect(() => {
    setMessages([]);
    loadMessages(true).then(scrollToBottom);
    const interval = setInterval(() => {
      loadMessages(false);
    }, 8000);
    return () => clearInterval(interval);
  }, [loadMessages, threadId]);

  useEffect(() => {
    const handleRealtime = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      const p = detail?.payload;
      if (!p) return;
      if (
        (p.collection === 'chats' && (p.senderId === recipient.id || p.receiverId === recipient.id)) ||
        (detail.eventName === 'chat_read' && p.readerId === recipient.id)
      ) {
        loadMessages().then(() => {
          if (p.senderId === recipient.id) scrollToBottom();
        });
      }
    };
    window.addEventListener('jois:realtime', handleRealtime);
    return () => window.removeEventListener('jois:realtime', handleRealtime);
  }, [recipient.id, loadMessages]);

  useEffect(() => {
    return () => {
      if (previewPdf?.blobUrl) {
        URL.revokeObjectURL(previewPdf.blobUrl);
      }
    };
  }, [previewPdf]);

  const isSafeAttachmentUrl = (url: string) => {
    if (!url || typeof url !== 'string') return false;
    if (url.startsWith('https://') || url.startsWith('http://') || url.startsWith('/')) return true;
    return /^data:(image\/(png|jpeg|jpg|webp|gif)|application\/pdf|text\/plain|application\/msword|application\/vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet)|application\/vnd\.ms-excel);base64,/i.test(url);
  };

  const isPdfAttachment = (att: Attachment) =>
    att.name?.toLowerCase().endsWith('.pdf') || att.url?.startsWith('data:application/pdf');

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>, pdfOnly = false) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (file.size > MAX_CHAT_FILE_BYTES) {
      showToast?.('File Too Large', 'error', 'Encrypted chat attachments must be 5MB or smaller.');
      return;
    }

    const mime = (file.type || '').toLowerCase();
    const isPdfFile = mime === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (pdfOnly && !isPdfFile) {
      showToast?.('PDF Required', 'error', 'Please select a valid PDF document (.pdf).');
      return;
    }
    if (mime && !ALLOWED_CHAT_MIMES.has(mime) && !isPdfFile) {
      showToast?.('Unsupported File', 'error', `File type (${mime}) is not supported.`);
      return;
    }

    setIsUploading(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(new Error('Could not read selected file.'));
        reader.readAsDataURL(file);
      });

      const attachment: Attachment = {
        name: file.name,
        url: dataUrl,
        type: mime.startsWith('image/') ? 'image' : 'document',
        size: file.size >= 1024 * 1024
          ? `${(file.size / (1024 * 1024)).toFixed(2)} MB`
          : `${Math.max(1, Math.round(file.size / 1024))} KB`
      };
      setPendingAttachments(prev => [...prev, attachment]);
    } catch (err: any) {
      showToast?.('Attachment Failed', 'error', err?.message || 'Could not attach file.');
    } finally {
      setIsUploading(false);
    }
  };

  const handleOpenPdf = (att: Attachment) => {
    if (!isSafeAttachmentUrl(att.url)) return;
    if (att.url.startsWith('data:')) {
      const blob = dataUrlToBlob(att.url);
      if (!blob) {
        showToast?.('Cannot Open PDF', 'error', 'PDF payload could not be decoded.');
        return;
      }
      if (previewPdf?.blobUrl) URL.revokeObjectURL(previewPdf.blobUrl);
      const blobUrl = URL.createObjectURL(blob);
      setPreviewPdf({ name: att.name, blobUrl });
    } else {
      setPreviewPdf({ name: att.name, blobUrl: att.url });
    }
  };

  const handleDownloadAttachment = (att: Attachment) => {
    if (!isSafeAttachmentUrl(att.url)) return;
    if (att.url.startsWith('data:')) {
      const blob = dataUrlToBlob(att.url);
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = att.name || 'document.pdf';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } else {
      const link = document.createElement('a');
      link.href = att.url;
      link.download = att.name || 'document';
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    }
  };

  const handleSendMessage = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if ((!inputText.trim() && pendingAttachments.length === 0) || isSending) return;

    const rawInput = inputText;
    const baseText = inputText.trim() || (pendingAttachments.some(isPdfAttachment) ? 'Sent an encrypted PDF document' : 'Sent an attachment');
    const textToSend = replyingTo
      ? `__REPLY__:${JSON.stringify(replyingTo)}::${baseText}`
      : baseText;
    const attachmentsToSend = [...pendingAttachments];
    const savedReply = replyingTo;

    setInputText('');
    setPendingAttachments([]);
    setReplyingTo(null);
    setShowEmojiPicker(false);
    setIsSending(true);

    const optimisticId = `temp-${Date.now()}`;
    const optimisticMsg: ChatMessage = {
      id: optimisticId,
      senderId: currentUser.id,
      receiverId: recipient.id,
      text: textToSend,
      timestamp: new Date().toISOString(),
      isRead: false,
      type: 'Private',
      attachments: attachmentsToSend
    };
    setMessages(prev => [...prev, optimisticMsg]);
    scrollToBottom();

    try {
      await schoolService.sendMessage(
        currentUser.id,
        currentUser.name,
        currentUser.role,
        recipient.id,
        textToSend,
        attachmentsToSend
      );
      await loadMessages();
      onMessageSent?.();
    } catch (err: any) {
      setMessages(prev => prev.filter(m => m.id !== optimisticId));
      setInputText(rawInput);
      setPendingAttachments(attachmentsToSend);
      setReplyingTo(savedReply);
      showToast?.('Send Failed', 'error', err?.message || 'Could not encrypt and send message.');
    } finally {
      setIsSending(false);
    }
  };

  const visibleMessages = useMemo(() => {
    if (!inChatSearch.trim()) return messages;
    const q = inChatSearch.toLowerCase();
    return messages.filter(m => {
      const parsed = parseReplyEnvelope(m.text);
      const attMatch = (m.attachments || []).some(a => a.name?.toLowerCase().includes(q));
      return parsed.body.toLowerCase().includes(q) || attMatch;
    });
  }, [messages, inChatSearch]);

  return (
    <div className="flex flex-col h-full min-h-0 min-w-0 w-full bg-[#EFEAE2] overflow-hidden relative">
      {/* WhatsApp-style Header */}
      <div className="px-3 py-2.5 sm:px-4 sm:py-3.5 bg-[#075E54] text-white flex justify-between items-center gap-2 shadow-sm shrink-0 min-w-0">
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
          {onClose && (
            <button onClick={onClose} aria-label="Back to conversations" className="md:hidden p-2 -ml-1 hover:bg-white/15 rounded-full text-white active:scale-95 transition-transform shrink-0">
              <ArrowLeft className="w-5 h-5" />
            </button>
          )}
          <div className="relative shrink-0">
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-white/20 flex items-center justify-center text-white font-bold text-sm sm:text-base overflow-hidden">
              {recipient.image ? <img src={recipient.image} alt={recipient.name} className="w-full h-full object-cover" /> : recipient.name[0]}
            </div>
            <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-[#25D366] border-2 border-[#075E54]" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="font-bold text-sm sm:text-lg leading-tight truncate">{recipient.name}</h3>
            <p className="text-[11px] sm:text-xs text-emerald-100 flex items-center gap-1 mt-0.5 truncate">
              <Lock className="w-3 h-3 shrink-0" /> <span className="truncate">{recipient.role} • End-to-End Encrypted</span>
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => { setShowSearchBar(prev => !prev); setInChatSearch(''); }}
            aria-label="Search in conversation"
            className="p-2 hover:bg-white/15 rounded-full text-white transition-colors"
          >
            <Search className="w-5 h-5" />
          </button>
          {onClose && (
            <button onClick={onClose} aria-label="Close chat" className="hidden md:flex p-2 hover:bg-white/15 rounded-full text-white">
              <X className="w-5 h-5" />
            </button>
          )}
        </div>
      </div>

      {showSearchBar && (
        <div className="px-4 py-2.5 bg-white border-b border-slate-200 flex items-center gap-2 shrink-0">
          <Search className="w-4 h-4 text-slate-400" />
          <input
            type="search"
            autoFocus
            value={inChatSearch}
            onChange={(e) => setInChatSearch(e.target.value)}
            placeholder="Search messages or PDF filenames..."
            className="flex-1 text-xs sm:text-sm font-medium text-slate-800 outline-none bg-transparent"
          />
          {inChatSearch && (
            <button type="button" onClick={() => setInChatSearch('')} className="text-slate-400 hover:text-slate-700">
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      )}

      {/* Chat Messages Canvas */}
      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-2.5 sm:px-6 py-3 sm:py-4 space-y-2.5 sm:space-y-3">
        {loadingMessages ? (
          <div className="space-y-3 py-2 animate-pulse">
            <div className="flex justify-start"><div className="h-12 w-3/5 bg-white/80 rounded-2xl rounded-tl-sm" /></div>
            <div className="flex justify-end"><div className="h-10 w-1/2 bg-[#D9FDD3]/80 rounded-2xl rounded-tr-sm" /></div>
            <div className="flex justify-start"><div className="h-14 w-2/3 bg-white/80 rounded-2xl rounded-tl-sm" /></div>
            <div className="flex justify-end"><div className="h-12 w-2/5 bg-[#D9FDD3]/80 rounded-2xl rounded-tr-sm" /></div>
          </div>
        ) : visibleMessages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4">
            <div className="bg-[#FFF5C4] text-[#54656F] px-4 py-3 rounded-xl text-xs sm:text-sm font-medium shadow-sm max-w-sm border border-amber-200/60">
              <div className="flex items-center justify-center gap-1.5 font-bold text-[#075E54] mb-1">
                <Lock className="w-4 h-4" /> End-to-End Encrypted
              </div>
              Messages and PDF documents with {recipient.name} are encrypted with AES-256-GCM inside the app.
            </div>
          </div>
        ) : (
          visibleMessages.map((msg, idx) => {
            const isMe = msg.senderId === currentUser.id;
            const isOptimistic = msg.id.startsWith('temp-');
            const parsed = parseReplyEnvelope(msg.text);
            const curBadge = getDateBadgeLabel(msg.timestamp);
            const prevBadge = idx > 0 ? getDateBadgeLabel(visibleMessages[idx - 1].timestamp) : '';
            const showDateDivider = idx === 0 || curBadge !== prevBadge;

            return (
              <React.Fragment key={msg.id}>
                {showDateDivider && (
                  <div className="flex justify-center my-2.5">
                    <span className="px-3.5 py-1 rounded-lg bg-white/90 text-[#54656F] text-xs font-bold uppercase tracking-wider shadow-sm">
                      {curBadge}
                    </span>
                  </div>
                )}

                <div className={`flex group items-start gap-1.5 min-w-0 w-full ${isMe ? 'justify-end' : 'justify-start'}`}>
                  {isMe && (
                    <button
                      type="button"
                      onClick={() => setReplyingTo({ name: 'You', text: parsed.body })}
                      aria-label="Reply to message"
                      className="hidden sm:flex opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity mt-1.5 p-1.5 rounded-full bg-white/95 text-slate-500 hover:text-[#075E54] shadow-sm shrink-0"
                    >
                      <CornerUpLeft className="w-4 h-4" />
                    </button>
                  )}
                  <div
                    className={`relative min-w-0 max-w-[88%] sm:max-w-[78%] rounded-2xl px-3.5 py-2 sm:px-4 sm:py-2.5 shadow-sm overflow-hidden ${
                      isMe ? 'bg-[#D9FDD3] text-slate-900 rounded-tr-sm' : 'bg-white text-slate-900 rounded-tl-sm'
                    }`}
                  >

                    {parsed.reply && (
                      <div className="mb-2 px-3 py-1.5 rounded-lg bg-black/5 border-l-4 border-[#25D366] text-xs sm:text-sm">
                        <p className="font-bold text-[#075E54] text-xs truncate">{parsed.reply.name}</p>
                        <p className="text-slate-600 text-xs truncate">{parsed.reply.text}</p>
                      </div>
                    )}

                    {msg.attachments && msg.attachments.length > 0 && (
                      <div className="space-y-2 mb-2">
                        {msg.attachments.map((att, aIdx) => {
                          if (!isSafeAttachmentUrl(att.url)) return null;
                          if (att.type === 'image') {
                            return <img key={aIdx} src={att.url} alt={att.name} className="max-h-56 rounded-xl object-cover" />;
                          }
                          const pdf = isPdfAttachment(att);
                          return (
                            <div
                              key={aIdx}
                              className="rounded-xl p-2.5 sm:p-3 border bg-white/90 border-slate-200 text-slate-800 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 min-w-0 max-w-full"
                            >
                              <div className="flex items-center gap-2 min-w-0 flex-1">
                                <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg flex items-center justify-center shrink-0 bg-rose-50 text-rose-600">
                                  <FileText className="w-4 h-4 sm:w-5 sm:h-5" />
                                </div>
                                <div className="min-w-0 flex-1">
                                  <p className="text-xs sm:text-sm font-bold truncate">{att.name}</p>
                                  <p className="text-[11px] text-slate-500 flex items-center gap-1 mt-0.5 truncate">
                                    <Lock className="w-3 h-3 text-emerald-600 shrink-0" /> <span className="truncate">{pdf ? 'Encrypted PDF' : 'Encrypted File'}{att.size ? ` • ${att.size}` : ''}</span>
                                  </p>
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {pdf && (
                                  <button
                                    type="button"
                                    onClick={() => handleOpenPdf(att)}
                                    aria-label={`View ${att.name}`}
                                    className="px-2.5 py-1.5 rounded-lg text-xs font-bold uppercase flex items-center gap-1 bg-[#075E54] text-white hover:bg-[#064e46]"
                                  >
                                    <Eye className="w-3.5 h-3.5" /> View
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleDownloadAttachment(att)}
                                  aria-label={`Download ${att.name}`}
                                  className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700"
                                >
                                  <Download className="w-4 h-4" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <p className="text-sm sm:text-base min-w-0 max-w-full break-words [overflow-wrap:anywhere] whitespace-pre-wrap leading-relaxed pr-1.5">{parsed.body}</p>
                    <div className="mt-1.5 flex items-center justify-end gap-1.5 text-[11px] text-slate-500 whitespace-nowrap shrink-0">
                      <span>{new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                      {isMe && (
                        isOptimistic ? (
                          <Check className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        ) : msg.isRead ? (
                          <CheckCheck className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                        ) : (
                          <CheckCheck className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        )
                      )}
                    </div>
                  </div>
                  {!isMe && (
                    <button
                      type="button"
                      onClick={() => setReplyingTo({ name: recipient.name, text: parsed.body })}
                      aria-label="Reply to message"
                      className="hidden sm:flex opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity mt-1.5 p-1.5 rounded-full bg-white/95 text-slate-500 hover:text-[#075E54] shadow-sm shrink-0"
                    >
                      <CornerUpLeft className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </React.Fragment>
            );
          })
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Quoted Reply Preview */}
      {replyingTo && (
        <div className="px-4 py-2 bg-[#F0F2F5] border-t border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="border-l-4 border-[#25D366] pl-2.5 min-w-0">
            <p className="text-xs font-bold text-[#075E54] truncate">Replying to {replyingTo.name}</p>
            <p className="text-xs text-slate-600 truncate">{replyingTo.text}</p>
          </div>
          <button type="button" onClick={() => setReplyingTo(null)} className="p-1 text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Pending Attachments Strip */}
      {pendingAttachments.length > 0 && (
        <div className="px-4 py-2 bg-[#F0F2F5] border-t border-slate-200 flex gap-2 overflow-x-auto shrink-0">
          {pendingAttachments.map((att, i) => (
            <div key={i} className="flex items-center gap-2 bg-white px-3 py-1.5 rounded-xl text-xs font-semibold border border-slate-200 shrink-0">
              <FileText className="w-4 h-4 text-rose-500 shrink-0" />
              <span className="truncate max-w-[160px] text-slate-800">{att.name}</span>
              {att.size && <span className="text-xs text-slate-400">{att.size}</span>}
              <button type="button" onClick={() => setPendingAttachments(prev => prev.filter((_, idx) => idx !== i))} className="text-rose-500 hover:text-rose-700">
                <X className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Quick Emoji Popover */}
      {showEmojiPicker && (
        <div className="px-4 py-2.5 bg-white border-t border-slate-200 flex items-center gap-2.5 overflow-x-auto shrink-0">
          {QUICK_EMOJIS.map(em => (
            <button
              key={em}
              type="button"
              onClick={() => setInputText(prev => `${prev}${em}`)}
              className="text-xl hover:scale-125 transition-transform p-1"
            >
              {em}
            </button>
          ))}
        </div>
      )}

      {/* WhatsApp-style Composer Bar */}
      <form onSubmit={handleSendMessage} className="px-2 py-2 sm:p-3 bg-[#F0F2F5] border-t border-slate-200 flex items-center gap-1.5 sm:gap-2 shrink-0 w-full min-w-0">
        <button
          type="button"
          onClick={() => setShowEmojiPicker(prev => !prev)}
          aria-label="Emoji picker"
          className="p-1.5 sm:p-2 text-slate-600 hover:bg-slate-200/70 rounded-full transition-colors shrink-0"
        >
          <Smile className="w-5 h-5" />
        </button>

        <button
          type="button"
          onClick={() => !isUploading && pdfInputRef.current?.click()}
          disabled={isUploading}
          aria-label="Attach PDF"
          title="Attach Encrypted PDF"
          className="p-1.5 sm:px-3 sm:py-2 bg-white hover:bg-rose-50 text-rose-600 rounded-full text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 transition-colors shrink-0 border border-slate-200"
        >
          {isUploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />}
          <span className="hidden sm:inline">PDF</span>
        </button>
        <input ref={pdfInputRef} type="file" className="hidden" onChange={(e) => handleFileChange(e, true)} accept="application/pdf,.pdf" />

        <button
          type="button"
          onClick={() => !isUploading && fileInputRef.current?.click()}
          disabled={isUploading}
          aria-label="Attach file"
          title="Attach Image or Document"
          className="p-1.5 sm:p-2 text-slate-600 hover:bg-slate-200/70 rounded-full transition-colors shrink-0"
        >
          <Paperclip className="w-5 h-5" />
        </button>
        <input ref={fileInputRef} type="file" className="hidden" onChange={(e) => handleFileChange(e, false)} accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.txt" />

        <input
          type="text"
          value={inputText}
          onChange={(e) => setInputText(e.target.value)}
          placeholder="Type a message..."
          className="flex-1 w-0 min-w-0 bg-white border border-slate-200 rounded-full px-3 sm:px-4 py-2 sm:py-2.5 text-sm sm:text-base focus:outline-none focus:border-[#075E54] transition-all"
        />
        <button
          type="submit"
          disabled={isSending || (!inputText.trim() && pendingAttachments.length === 0)}
          aria-label="Send message"
          className="w-10 h-10 sm:w-11 sm:h-11 bg-[#075E54] hover:bg-[#064e46] text-white rounded-full disabled:opacity-50 disabled:cursor-not-allowed transition-all shadow-sm shrink-0 flex items-center justify-center"
        >
          {isSending ? <Loader2 className="w-4 h-4 sm:w-5 sm:h-5 animate-spin" /> : <Send className="w-4 h-4 sm:w-5 sm:h-5" />}
        </button>
      </form>

      {/* In-App Decrypted PDF Viewer Modal */}
      {previewPdf && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-[260] flex items-center justify-center bg-slate-900/75 backdrop-blur-sm p-3 sm:p-6">
          <div className="bg-white rounded-3xl w-full max-w-4xl h-[88vh] shadow-2xl overflow-hidden flex flex-col">
            <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between bg-slate-50 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <FileText className="w-5 h-5 text-rose-500 shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-black text-slate-900 truncate">{previewPdf.name}</p>
                  <p className="text-[10px] font-bold text-emerald-600 uppercase tracking-wider flex items-center gap-1">
                    <Lock className="w-3 h-3" /> Decrypted In-App PDF Viewer
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={previewPdf.blobUrl}
                  download={previewPdf.name}
                  className="px-3.5 py-2 rounded-xl bg-[#075E54] hover:bg-[#064e46] text-white text-xs font-black uppercase tracking-wider flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" /> Download
                </a>
                <button
                  type="button"
                  onClick={() => setPreviewPdf(null)}
                  aria-label="Close PDF viewer"
                  className="p-2 rounded-xl bg-slate-200/70 hover:bg-slate-200 text-slate-700"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            {typeof window !== 'undefined' && (/Android|webOS|iPhone|iPad|iPod/i.test(navigator.userAgent || '') || (typeof navigator.pdfViewerEnabled === 'boolean' && !navigator.pdfViewerEnabled) || window.innerWidth < 768) ? (
              <div className="flex-1 flex flex-col items-center justify-center p-6 text-center bg-slate-50 gap-4">
                <div className="w-14 h-14 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center">
                  <FileText className="w-7 h-7" />
                </div>
                <div className="max-w-xs space-y-1">
                  <p className="text-sm font-black text-slate-900 break-words">{previewPdf.name}</p>
                  <p className="text-xs font-medium text-slate-500">Inline PDF preview is not supported on this mobile device. Tap Download to open it in your PDF reader.</p>
                </div>
                <a
                  href={previewPdf.blobUrl}
                  download={previewPdf.name}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#075E54] hover:bg-[#064e46] text-white text-xs font-black uppercase tracking-wider flex items-center gap-2"
                >
                  <Download className="w-4 h-4" /> Download PDF
                </a>
              </div>
            ) : (
              <iframe
                src={previewPdf.blobUrl}
                title={previewPdf.name}
                className="w-full flex-1 border-0 bg-slate-100"
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
};
