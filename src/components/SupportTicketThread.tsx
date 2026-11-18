import React from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Lock,
  MessageSquare,
  Send,
} from 'lucide-react';
import {
  getLatestTicketMessage,
  getTicketThreadMessages,
  isTicketClosedStatus,
} from '../lib/firestoreApi';
import type { SupportTicket } from '../types/lifora';

interface SupportTicketThreadProps {
  ticket: SupportTicket;
  viewerRole: 'customer' | 'admin';
  expanded: boolean;
  onToggleExpand: () => void;
  customerName?: string;
  customerEmail?: string;
  replyDraft: string;
  onReplyDraftChange: (value: string) => void;
  onSendReply: () => Promise<void>;
  onResolveAndClose?: (closingNote?: string) => Promise<void>;
  busy?: boolean;
}

const TYPE_LABELS: Record<SupportTicket['type'], string> = {
  replacement_card: 'Replacement Card',
  profile_help: 'Medical Profile Help',
  billing: 'Billing & Payment',
  general: 'General Inquiry',
};

function formatMsgTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function SupportTicketThread({
  ticket,
  viewerRole,
  expanded,
  onToggleExpand,
  customerName,
  customerEmail,
  replyDraft,
  onReplyDraftChange,
  onSendReply,
  onResolveAndClose,
  busy = false,
}: SupportTicketThreadProps) {
  const closed = isTicketClosedStatus(ticket.status);
  const messages = getTicketThreadMessages(ticket);
  const latestMsg = getLatestTicketMessage(ticket);
  const latestIsSupport =
    latestMsg?.senderRole === 'admin' || latestMsg?.senderRole === 'super_admin';

  // Whether the current viewer has an incoming message / needs to respond
  const hasActionForViewer =
    !closed &&
    ((viewerRole === 'admin' && (ticket.status === 'open' || !latestIsSupport)) ||
      (viewerRole === 'customer' && latestIsSupport));

  const statusBadge = closed
    ? {
        label: 'Resolved & Closed',
        cls: 'bg-emerald-100/80 text-emerald-900 border-emerald-200',
      }
    : ticket.status === 'in_progress'
      ? {
          label: 'Active · In Progress',
          cls: 'bg-blue-100 text-blue-900 border-blue-200',
        }
      : {
          label: 'Active · Open',
          cls: 'bg-amber-100 text-amber-900 border-amber-300',
        };

  const displayCustomer =
    customerName ||
    ticket.userName ||
    customerEmail ||
    ticket.userEmail ||
    `User ${ticket.userId.slice(0, 6)}`;

  // Distinct card & header colors for Active vs Closed/Resolved chats
  const cardWrapperCls = closed
    ? expanded
      ? 'border-slate-300 bg-slate-50/70'
      : 'border-slate-200 bg-slate-50/50 hover:border-slate-300'
    : expanded
      ? 'border-blue-400 bg-white ring-1 ring-blue-100 shadow-xs'
      : 'border-blue-200 bg-blue-50/30 hover:border-blue-300';

  const headerBtnCls = closed
    ? expanded
      ? 'bg-slate-100 border-b border-slate-200'
      : 'bg-slate-100/70 hover:bg-slate-100'
    : expanded
      ? 'bg-blue-50/85 border-b border-blue-200'
      : 'bg-blue-50/50 hover:bg-blue-50/90';

  return (
    <div className={`border rounded-xl overflow-hidden transition-colors ${cardWrapperCls}`}>
      {/* Clickable Compact Header Row */}
      <button
        type="button"
        onClick={onToggleExpand}
        aria-expanded={expanded}
        className={`w-full text-left px-4 py-3 flex items-center justify-between gap-3 transition-colors ${headerBtnCls}`}
      >
        <div className="flex items-start gap-2.5 min-w-0 flex-1">
          <span className="mt-0.5 text-slate-500 shrink-0">
            {expanded ? (
              <ChevronDown className="w-4 h-4" />
            ) : (
              <ChevronRight className="w-4 h-4" />
            )}
          </span>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  closed
                    ? 'bg-emerald-500'
                    : hasActionForViewer
                      ? 'bg-amber-500 animate-pulse'
                      : 'bg-blue-600'
                }`}
              />
              <h3
                className={`text-sm font-bold truncate ${
                  closed ? 'text-slate-700' : 'text-slate-950'
                }`}
              >
                {ticket.subject}
              </h3>
              <span
                className={`px-2 py-0.5 text-[10px] font-semibold rounded border ${
                  closed
                    ? 'bg-white/80 border-slate-200 text-slate-500'
                    : 'bg-white border-blue-200 text-blue-800'
                }`}
              >
                {TYPE_LABELS[ticket.type] || ticket.type}
              </span>
              {hasActionForViewer && (
                <span className="px-2 py-0.5 text-[10px] font-bold rounded bg-rose-600 text-white">
                  {viewerRole === 'admin' ? 'Needs Reply' : 'New Reply'}
                </span>
              )}
            </div>

            {/* Secondary crisp meta / 1-line preview */}
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
              {viewerRole === 'admin' && (
                <span className="font-semibold text-slate-700 truncate max-w-[200px]">
                  {displayCustomer}
                </span>
              )}
              {!expanded && latestMsg && (
                <span className="truncate max-w-md text-slate-500">
                  {viewerRole === 'admin' ? '· ' : ''}
                  {latestIsSupport ? 'Support: ' : viewerRole === 'customer' ? 'You: ' : ''}
                  {latestMsg.text}
                </span>
              )}
              {expanded && viewerRole === 'admin' && (customerEmail || ticket.userEmail) && (
                <span className="text-slate-500">· {customerEmail || ticket.userEmail}</span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {latestMsg?.createdAt && (
            <span className="hidden sm:inline text-[11px] text-slate-500 tabular-nums">
              {formatMsgTime(latestMsg.createdAt)}
            </span>
          )}
          <span
            className={`inline-flex items-center gap-1 px-2.5 py-0.5 text-[11px] font-semibold rounded-md border ${statusBadge.cls}`}
          >
            {closed ? <Lock className="w-3 h-3" /> : <MessageSquare className="w-3 h-3" />}
            {statusBadge.label}
          </span>
        </div>
      </button>

      {/* Conversation Body + Composer (only when expanded) */}
      {expanded && (
        <>
          <div
            className={`p-4 space-y-2.5 max-h-72 overflow-y-auto ${
              closed ? 'bg-slate-50/80' : 'bg-slate-50/40'
            }`}
          >
            {messages.map((msg) => {
              const isSupportSender =
                msg.senderRole === 'admin' || msg.senderRole === 'super_admin';
              const isOwnMessage =
                viewerRole === 'customer' ? !isSupportSender : isSupportSender;

              const senderHeading = isSupportSender
                ? msg.senderRole === 'super_admin'
                  ? `${msg.senderName || 'LIFORA'} (Super Admin)`
                  : `${msg.senderName || 'LIFORA Support'} (Admin)`
                : viewerRole === 'customer'
                  ? 'You'
                  : msg.senderName || displayCustomer;

              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${isOwnMessage ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[85%] rounded-xl px-3.5 py-2 text-xs border ${
                      isSupportSender
                        ? 'bg-blue-50 border-blue-200 text-slate-900'
                        : 'bg-white border-slate-200 text-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3 mb-0.5">
                      <span
                        className={`font-semibold text-[11px] ${
                          isSupportSender ? 'text-blue-800' : 'text-slate-700'
                        }`}
                      >
                        {senderHeading}
                      </span>
                      {msg.createdAt && (
                        <span className="text-[10px] text-slate-400 tabular-nums">
                          {formatMsgTime(msg.createdAt)}
                        </span>
                      )}
                    </div>
                    <p className="whitespace-pre-wrap leading-relaxed">{msg.text}</p>
                  </div>
                </div>
              );
            })}
          </div>

          {closed ? (
            <div className="px-4 py-2.5 bg-emerald-50/70 border-t border-emerald-200 flex items-center gap-2 text-xs text-emerald-900">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>
                <strong>Resolved &amp; Closed</strong>
                {ticket.closedAt ? ` · ${formatMsgTime(ticket.closedAt)}` : ''}
              </span>
            </div>
          ) : (
            <div className="p-3 bg-white border-t border-blue-100 space-y-2">
              <textarea
                rows={2}
                maxLength={1500}
                value={replyDraft}
                onChange={(e) => onReplyDraftChange(e.target.value)}
                placeholder={
                  viewerRole === 'admin'
                    ? 'Write a reply to the customer...'
                    : 'Write a reply to LIFORA Support...'
                }
                className="w-full border border-slate-300 rounded-lg px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
              <div className="flex flex-wrap items-center justify-end gap-2">
                {viewerRole === 'admin' && onResolveAndClose && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void onResolveAndClose(replyDraft.trim() || undefined)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-900 bg-emerald-100 hover:bg-emerald-200 border border-emerald-300 disabled:opacity-50 rounded-lg"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Mark Resolved &amp; Close
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy || !replyDraft.trim()}
                  onClick={() => void onSendReply()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg"
                >
                  <Send className="w-3.5 h-3.5" />
                  {viewerRole === 'admin' ? 'Send Reply' : 'Send Reply'}
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
