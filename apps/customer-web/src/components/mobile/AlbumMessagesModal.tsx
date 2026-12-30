import { useState } from 'react';
import { Loader2, MessageCircleHeart, Send, X } from 'lucide-react';
import type { AlbumMessage } from '@selfbooth/shared';

interface AlbumMessagesModalProps {
  open: boolean;
  messages: AlbumMessage[];
  defaultAuthor?: string;
  onClose: () => void;
  onSubmitMessage: (authorName: string, content: string) => Promise<void>;
}

function formatMessageTime(raw: string): string {
  const parsed = new Date(raw.replace(' ', 'T'));
  if (Number.isNaN(parsed.getTime())) return raw;
  const dd = String(parsed.getDate()).padStart(2, '0');
  const mm = String(parsed.getMonth() + 1).padStart(2, '0');
  const hh = String(parsed.getHours()).padStart(2, '0');
  const mi = String(parsed.getMinutes()).padStart(2, '0');
  return `${dd}/${mm} ${hh}:${mi}`;
}

export function AlbumMessagesModal({
  open,
  messages,
  defaultAuthor = '',
  onClose,
  onSubmitMessage,
}: AlbumMessagesModalProps) {
  const [authorName, setAuthorName] = useState(defaultAuthor);
  const [content, setContent] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = content.trim();
    if (!trimmed) {
      setError('Vui lòng viết vài lời nhắn ngắn gọn.');
      return;
    }
    setError(null);
    setSending(true);
    try {
      await onSubmitMessage(authorName.trim(), trimmed);
      setContent('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể gửi lời nhắn.');
    } finally {
      setSending(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Lời nhắn Album"
      className="fixed inset-0 z-[65] bg-black/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-[460px] bg-[#FFFDF9] border-t-2 sm:border-2 border-[#18181B] rounded-t-2xl sm:rounded-2xl shadow-2xl flex flex-col max-h-[82dvh] overflow-hidden">
        <div className="px-4 py-3 border-b-2 border-[#18181B] bg-[#FFF8E7] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <MessageCircleHeart className="w-4 h-4 text-rose-600" />
            <h2 className="text-xs font-black uppercase text-[#18181B]">
              Lời nhắn kỷ niệm ({messages.length})
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng lời nhắn"
            className="w-7 h-7 rounded-lg bg-white border-[1.5px] border-[#18181B] flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Messages List */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
          {messages.length === 0 ? (
            <div className="text-center py-8 space-y-1">
              <div className="text-xs font-black text-zinc-700">Chưa có lời nhắn nào</div>
              <p className="text-[11px] font-semibold text-zinc-500">
                Hãy để lại lời nhắn đầu tiên cho album khoảnh khắc này nhé!
              </p>
            </div>
          ) : (
            messages.map((msg) => (
              <div
                key={msg.id}
                className="rounded-xl bg-white border-[1.5px] border-[#18181B] px-3 py-2.5 space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-black text-[#18181B] truncate">
                    {msg.author_name}
                  </span>
                  <span className="text-[10px] font-bold text-zinc-400 shrink-0">
                    {formatMessageTime(msg.created_at)}
                  </span>
                </div>
                <p className="text-xs font-semibold text-zinc-700 break-words leading-relaxed">
                  {msg.content}
                </p>
              </div>
            ))
          )}
        </div>

        {/* Input Form */}
        <form
          onSubmit={handleSubmit}
          className="p-3.5 border-t-2 border-[#18181B] bg-white space-y-2"
        >
          <input
            type="text"
            value={authorName}
            onChange={(e) => setAuthorName(e.target.value)}
            maxLength={40}
            placeholder="Tên của bạn (không bắt buộc)"
            className="neo-input w-full px-3 py-2 text-xs font-bold"
          />
          <div className="flex gap-2">
            <input
              type="text"
              value={content}
              onChange={(e) => setContent(e.target.value)}
              maxLength={200}
              placeholder="Viết lời nhắn ngắn (tối đa 200 ký tự)..."
              className="neo-input flex-1 px-3 py-2 text-xs font-semibold"
            />
            <button
              type="submit"
              disabled={sending || !content.trim()}
              className="neo-btn bg-[#FFE066] px-3.5 py-2 text-xs flex items-center gap-1 shrink-0"
            >
              {sending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
              <span>Gửi</span>
            </button>
          </div>
          <div className="flex items-center justify-between text-[10px] font-bold">
            <span className="text-rose-600">{error || ''}</span>
            <span className="text-zinc-400">{content.length}/200</span>
          </div>
        </form>
      </div>
    </div>
  );
}
