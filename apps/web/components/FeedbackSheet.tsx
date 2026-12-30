"use client";

import { useState, useRef } from "react";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import type { FeedbackType } from "@/lib/types";

const FEEDBACK_MAX_ATTACHMENTS = 4;
const ATTACHMENT_MAX_BYTES = 2 * 1024 * 1024; // 2097152

interface TypeOption {
  value: FeedbackType;
  label: string;
  /** 选中态描边色 + 文字色（语义 token） */
  activeCls: string;
}

const TYPE_OPTIONS: TypeOption[] = [
  {
    value: "BUG",
    label: "Bug 反馈",
    activeCls: "border-destructive text-destructive bg-destructive/5",
  },
  {
    value: "SUGGESTION",
    label: "功能建议",
    activeCls: "border-sage text-sage bg-sage-mist",
  },
  {
    value: "INQUIRY",
    label: "使用咨询",
    activeCls: "border-info text-info bg-info/5",
  },
];

interface PendingAttachment {
  /** 本地预览 URL */
  previewUrl: string;
  /** 已上传到上游得到的 https url（未上传完成为 undefined） */
  remoteUrl?: string;
  fileName: string;
  uploading: boolean;
  error?: string;
}

interface FeedbackSheetProps {
  children?: React.ReactNode;
}

export function FeedbackSheet({ children }: FeedbackSheetProps) {
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<FeedbackType>("BUG");
  const [description, setDescription] = useState("");
  const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  function reset() {
    setType("BUG");
    setDescription("");
    for (const a of attachments) {
      if (a.previewUrl) URL.revokeObjectURL(a.previewUrl);
    }
    setAttachments([]);
    setError(null);
    setSubmitting(false);
  }

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      // 关闭时清理（state 在动画结束后才更新，此处顺手清）
      setTimeout(reset, 300);
    }
  }

  async function handleFiles(files: FileList | null) {
    if (!files || files.length === 0) return;

    const remaining = FEEDBACK_MAX_ATTACHMENTS - attachments.length;
    if (remaining <= 0) {
      setError(`最多上传 ${FEEDBACK_MAX_ATTACHMENTS} 张截图。`);
      return;
    }

    const picked = Array.from(files).slice(0, remaining);
    if (Array.from(files).length > remaining) {
      setError(`最多上传 ${FEEDBACK_MAX_ATTACHMENTS} 张截图，已选前 ${remaining} 张。`);
    } else {
      setError(null);
    }

    // 先物化本地预览态
    const newItems: PendingAttachment[] = picked.map((f) => ({
      previewUrl: URL.createObjectURL(f),
      fileName: f.name,
      uploading: true,
    }));
    setAttachments((prev) => [...prev, ...newItems]);

    // 逐张上传（顺序：失败不阻塞后续）
    for (let i = 0; i < picked.length; i++) {
      const file = picked[i];
      const itemIdx = attachments.length + i;

      // 前端前置：mime + size
      if (!file.type.startsWith("image/")) {
        setAttachments((prev) =>
          updateAt(prev, itemIdx, { uploading: false, error: "仅支持图片格式" })
        );
        continue;
      }
      if (file.size > ATTACHMENT_MAX_BYTES) {
        setAttachments((prev) => updateAt(prev, itemIdx, { uploading: false, error: "超过 2MB" }));
        continue;
      }

      try {
        const fd = new FormData();
        fd.append("file", file);
        const res = await fetch("/api/feedback/attachments", {
          method: "POST",
          body: fd,
        });
        const data = (await res.json().catch(() => ({}))) as {
          url?: string;
          error?: string;
        };
        if (!res.ok || !data.url) {
          setAttachments((prev) =>
            updateAt(prev, itemIdx, {
              uploading: false,
              error: data.error ?? "上传失败",
            })
          );
          continue;
        }
        setAttachments((prev) =>
          updateAt(prev, itemIdx, { uploading: false, remoteUrl: data.url })
        );
      } catch {
        setAttachments((prev) => updateAt(prev, itemIdx, { uploading: false, error: "网络异常" }));
      }
    }
  }

  function removeAttachment(idx: number) {
    setAttachments((prev) => {
      const a = prev[idx];
      if (a?.previewUrl) URL.revokeObjectURL(a.previewUrl);
      return prev.filter((_, i) => i !== idx);
    });
  }

  async function handleSubmit() {
    const trimmed = description.trim();
    if (trimmed.length < 1) {
      setError("请填写反馈描述。");
      return;
    }
    if (attachments.some((a) => a.uploading)) {
      setError("请等待附件上传完成。");
      return;
    }
    const remoteUrls = attachments
      .map((a) => a.remoteUrl)
      .filter((u): u is string => typeof u === "string");
    if (attachments.some((a) => !a.remoteUrl && !a.error)) {
      // 理论上不会到这；保险
      setError("部分附件未就绪，请删除后重试。");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type,
          description: trimmed,
          attachments: remoteUrls.length > 0 ? remoteUrls : undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        feedback?: { id: string };
        error?: string;
        code?: string;
      };
      if (!res.ok) {
        if (res.status === 429 || data.code === "rate_limited") {
          setError("提交太频繁，请稍后再试。");
        } else {
          setError(data.error ?? "提交失败，请稍后再试。");
        }
        setSubmitting(false);
        return;
      }
      // 成功：关闭 + 清空
      setOpen(false);
      setTimeout(reset, 300);
    } catch {
      setError("网络异常，请稍后再试。");
      setSubmitting(false);
    }
  }

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      <SheetTrigger asChild>
        {children ?? (
          <button
            type="button"
            className="flex items-center gap-2 px-3 py-2 rounded-md text-sm text-muted-foreground hover:text-foreground hover:bg-muted transition-colors w-full"
          >
            反馈
          </button>
        )}
      </SheetTrigger>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>提交反馈</SheetTitle>
        </SheetHeader>

        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-5">
          {/* 类型选择 */}
          <div className="space-y-2">
            <label className="text-xs text-muted-foreground">反馈类型</label>
            <div className="grid grid-cols-3 gap-2">
              {TYPE_OPTIONS.map((opt) => {
                const active = type === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setType(opt.value)}
                    className={cn(
                      "px-2 py-2 rounded-md border text-xs transition-all",
                      active
                        ? opt.activeCls
                        : "border-border text-muted-foreground hover:text-foreground hover:bg-muted"
                    )}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 描述 */}
          <div className="space-y-2">
            <label className="text-xs text-muted-foreground">描述</label>
            <Textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="请详细描述遇到的问题、想要的功能或疑问…"
              rows={5}
              maxLength={2000}
            />
            <div className="text-[10px] text-muted-foreground text-right">
              {description.length}/2000
            </div>
          </div>

          {/* 截图 */}
          <div className="space-y-2">
            <label className="text-xs text-muted-foreground">
              截图（最多 {FEEDBACK_MAX_ATTACHMENTS} 张，单张 ≤ 2MB）
            </label>
            <div className="flex flex-wrap gap-2">
              {attachments.map((a, i) => (
                <div
                  key={i}
                  className="relative w-20 h-20 rounded-md border border-border overflow-hidden bg-muted group"
                >
                  {/* 附件预览：动态 blob/远程 URL，原生 img 即可 */}
                  <img src={a.previewUrl} alt={a.fileName} className="w-full h-full object-cover" />
                  {a.uploading && (
                    <div className="absolute inset-0 bg-foreground/30 flex items-center justify-center">
                      <span className="text-[10px] text-background">上传中…</span>
                    </div>
                  )}
                  {a.error && (
                    <div
                      className="absolute inset-0 bg-destructive/80 flex items-center justify-center p-1"
                      title={a.error}
                    >
                      <span className="text-[9px] text-center text-white leading-tight">
                        {a.error}
                      </span>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => removeAttachment(i)}
                    className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-foreground/60 text-background text-[10px] flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                    aria-label="删除截图"
                  >
                    ×
                  </button>
                </div>
              ))}
              {attachments.length < FEEDBACK_MAX_ATTACHMENTS && (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-20 h-20 rounded-md border border-dashed border-border text-muted-foreground hover:text-foreground hover:border-foreground/30 transition-colors flex items-center justify-center text-xl"
                  aria-label="添加截图"
                >
                  +
                </button>
              )}
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(e) => {
                  handleFiles(e.target.files);
                  e.target.value = "";
                }}
              />
            </div>
          </div>

          {error && (
            <p className="text-xs text-destructive" role="alert">
              {error}
            </p>
          )}
        </div>

        <div className="px-6 py-4 border-t border-border/40 flex items-center justify-between gap-2">
          <a href="/feedback" className="text-xs text-muted-foreground hover:text-foreground">
            查看我的反馈 →
          </a>
          <div className="flex gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => handleOpenChange(false)}
              disabled={submitting}
            >
              取消
            </Button>
            <Button
              size="sm"
              onClick={handleSubmit}
              disabled={submitting || attachments.some((a) => a.uploading)}
            >
              {submitting ? "提交中…" : "提交"}
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

function updateAt<T>(arr: T[], idx: number, patch: Partial<T>): T[] {
  if (idx < 0 || idx >= arr.length) return arr;
  return arr.map((item, i) => (i === idx ? { ...item, ...patch } : item));
}
