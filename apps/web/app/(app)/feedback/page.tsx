import { getServerUser } from "@/lib/server-auth";
import { FeedbackList } from "@/components/FeedbackList";

export default async function FeedbackPage() {
  const user = await getServerUser();
  const userEmail = user?.email ?? "";

  return (
    <div className="max-w-2xl mx-auto px-4 py-6">
      <header className="mb-6">
        <h1 className="text-xl font-semibold">我的反馈</h1>
        <p className="text-sm text-muted-foreground mt-1">
          查看你提交的 Bug、建议和咨询，与管理员对话。
        </p>
      </header>
      <FeedbackList userEmail={userEmail} />
    </div>
  );
}
