"use client";

import { useState, useEffect, useCallback } from "react";
import { FeedbackDetail } from "@/components/FeedbackDetail";
import type { Feedback } from "@/lib/types";
import { cn } from "@/lib/utils";

interface FeedbackListProps {
  userEmail: string;
}

const STATUS_META: Record<string, { label: string; cls: string }> = {
  PENDING: { label: "待处理", cls: "text-warning bg-warning/10" },
  IN_PROGRESS: { label: "处理中", cls: "text-info bg-info/10" },
  RESOLVED: { label: "已解决", cls: "text-sage bg-sage-mist" },
  CLOSED: { label: "已关闭", cls: "text-muted-foreground bg-muted" },
  IGNORED: { label: "已关闭", cls: "text-muted-foreground bg-muted" },
};

const TYPE_LABEL: Record<string, string> = {
  BUG: "Bug",
  SUGGESTION: "建议",
  INQUIRY: "咨询",
};

export function FeedbackList({ userEmail }: FeedbackListProps) {
  const [feedbacks, setFeedbacks] = useState<Feedback[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/feedback/mine", { cache: "no-store" });
      const data = (await res.json().catch(() => ({}))) as {
        feedbacks?: Feedback[];
        error?: string;
      };
      if (!res.ok) {
        setError(data.error ?? "加载失败");
        setFeedbacks([]);
        return;
      }
      setFeedbacks(Array.isArray(data.feedbacks) ? data.feedbacks : []);
    } catch {
      setError("网络异常");
      setFeedbacks([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) {
    return (
      <div className="space-y-3">
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="h-20 rounded-md border border-border/60 bg-muted/40 animate-pulse"
          />
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div className="text-center py-12">
        <p className="text-sm text-destructive mb-3">{error}</p>
        <button onClick={() => void load()} className="text-sm text-sage hover:text-sage-light">
          重试
        </button>
      </div>
    );
  }

  if (!feedbacks || feedbacks.length === 0) {
    return (
      <div className="text-center py-16">
        <p className="text-sm text-muted-foreground">还没有提交过反馈。</p>
        <a href="/" className="inline-block mt-3 text-sm text-sage hover:text-sage-light">
          返回首页 →
        </a>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {feedbacks.map((fb) => {
        const expanded = expandedId === fb.id;
        const status = STATUS_META[fb.status] ?? STATUS_META.PENDING;
        const lastMessage = fb.messages?.[fb.messages.length - 1];
        const adminReplied = fb.messages?.some((m) => m.authorRole === "ADMIN");

        return (
          <div
            key={fb.id}
            className="rounded-md border border-border/60 bg-background overflow-hidden"
          >
            <button
              type="button"
              onClick={() => setExpandedId(expanded ? null : fb.id)}
              className="w-full text-left px-4 py-3 hover:bg-muted/40 transition-colors"
            >
              <div className="flex items-center gap-2 mb-1">
                <span className={cn("text-[10px] px-1.5 py-0.5 rounded font-medium", status.cls)}>
                  {status.label}
                </span>
                {fb.type && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                    {TYPE_LABEL[fb.type] ?? fb.type}
                  </span>
                )}
                {adminReplied && <span className="text-[10px] text-sage">● 有新回复</span>}
                <span className="ml-auto text-[10px] text-muted-foreground">
                  {formatDate(fb.createdAt)}
                </span>
              </div>
              <p className="text-sm text-foreground line-clamp-2">
                {fb.description ?? lastMessage?.content ?? "(无内容)"}
              </p>
            </button>

            {expanded && (
              <FeedbackDetail
                feedback={fb}
                userEmail={userEmail}
                onMessageAppended={(message) => {
                  setFeedbacks((prev) =>
                    (prev ?? []).map((it) =>
                      it.id === fb.id
                        ? {
                            ...it,
                            messages: [...(it.messages ?? []), message],
                            updatedAt: message.createdAt ?? it.updatedAt,
                          }
                        : it
                    )
                  );
                }}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

function formatDate(iso?: string): string {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    const now = new Date();
    const sameDay =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();
    if (sameDay) {
      return d.toLocaleTimeString("zh-CN", {
        hour: "2-digit",
        minute: "2-digit",
      });
    }
    return d.toLocaleDateString("zh-CN", {
      month: "2-digit",
      day: "2-digit",
    });
  } catch {
    return "";
  }
}
