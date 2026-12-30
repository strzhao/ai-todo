"use client";

import { useState, useRef, useEffect } from "react";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Feedback, FeedbackMessage } from "@/lib/types";

interface FeedbackDetailProps {
  feedback: Feedback;
  userEmail: string;
  /** 追加消息成功后回调，父组件据此刷新列表。 */
  onMessageAppended?: (message: FeedbackMessage) => void;
}

export function FeedbackDetail({ feedback, userEmail, onMessageAppended }: FeedbackDetailProps) {
  const [content, setContent] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const messages = feedback.messages ?? [];

  // 展开时滚到底部
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [feedback.id, messages.length]);

  // 状态 RESOLVED / CLOSED 不允许追加消息
  const closed =
    feedback.status === "RESOLVED" || feedback.status === "CLOSED" || feedback.status === "IGNORED";

  async function handleAppend() {
    const trimmed = content.trim();
    if (trimmed.length < 1) return;

    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/feedback/${encodeURIComponent(feedback.id)}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: trimmed }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        message?: FeedbackMessage;
        error?: string;
        code?: string;
      };
      if (!res.ok || !data.message) {
        setError(data.error ?? "发送失败");
        setSubmitting(false);
        return;
      }
      onMessageAppended?.({
        ...data.message,
        authorRole: "USER",
      });
      setContent("");
    } catch {
      setError("网络异常");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="border-t border-border/40">
      {/* 消息流 */}
      <div ref={scrollRef} className="max-h-80 overflow-y-auto px-4 py-3 space-y-3 bg-muted/20">
        {/* 最初描述（作为第 0 条 USER 消息） */}
        {feedback.description && (
          <MessageBubble
            role="USER"
            content={feedback.description}
            timestamp={feedback.createdAt}
            userEmail={userEmail}
          />
        )}

        {messages.map((m, i) => (
          <MessageBubble
            key={m.id ?? i}
            role={m.authorRole}
            content={m.content}
            timestamp={m.createdAt}
            userEmail={userEmail}
          />
        ))}

        {messages.length === 0 && !feedback.description && (
          <p className="text-center text-xs text-muted-foreground py-4">（无消息）</p>
        )}
      </div>

      {/* 追加输入 */}
      {!closed ? (
        <div className="px-4 py-3 border-t border-border/40">
          <Textarea
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="补充信息或追问…"
            rows={2}
            maxLength={2000}
            disabled={submitting}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void handleAppend();
              }
            }}
          />
          <div className="flex items-center justify-between mt-2">
            <span className="text-[10px] text-muted-foreground">⌘/Ctrl + Enter 发送</span>
            <Button
              size="sm"
              onClick={() => void handleAppend()}
              disabled={submitting || content.trim().length < 1}
            >
              {submitting ? "发送中…" : "发送"}
            </Button>
          </div>
          {error && (
            <p className="text-xs text-destructive mt-2" role="alert">
              {error}
            </p>
          )}
        </div>
      ) : (
        <div className="px-4 py-3 border-t border-border/40 text-center">
          <span className="text-xs text-muted-foreground">
            此反馈已{feedback.status === "RESOLVED" ? "解决" : "关闭"}，无法继续回复。
            如有新问题请重新提交反馈。
          </span>
        </div>
      )}

      {/* 附件预览（如有） */}
      {feedback.attachments && feedback.attachments.length > 0 && (
        <div className="px-4 py-3 border-t border-border/40">
          <p className="text-[10px] text-muted-foreground mb-2">附件</p>
          <div className="flex flex-wrap gap-2">
            {feedback.attachments.map((a) => (
              <a
                key={a.id}
                href={a.url}
                target="_blank"
                rel="noopener noreferrer"
                className="block w-16 h-16 rounded-md border border-border overflow-hidden bg-muted"
              >
                {/* 附件缩略图：动态远程 URL，原生 img */}
                <img src={a.url} alt="附件" className="w-full h-full object-cover" />
              </a>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

interface MessageBubbleProps {
  role: "ADMIN" | "USER";
  content: string;
  timestamp?: string;
  userEmail: string;
}

function MessageBubble({ role, content, timestamp }: MessageBubbleProps) {
  const isAdmin = role === "ADMIN";
  return (
    <div className={cn("flex flex-col gap-1", isAdmin ? "items-start" : "items-end")}>
      <span className={cn("text-[10px]", isAdmin ? "text-sage" : "text-muted-foreground")}>
        {isAdmin ? "管理员" : "我"}
      </span>
      <div
        className={cn(
          "max-w-[80%] px-3 py-2 rounded-md text-sm whitespace-pre-wrap break-words",
          isAdmin
            ? "bg-sage-mist text-foreground rounded-tl-none"
            : "bg-primary text-primary-foreground rounded-tr-none"
        )}
      >
        {content}
      </div>
      {timestamp && (
        <span className="text-[10px] text-muted-foreground">{formatTime(timestamp)}</span>
      )}
    </div>
  );
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}
