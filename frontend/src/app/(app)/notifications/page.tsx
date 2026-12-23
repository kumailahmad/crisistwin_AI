"use client";
import Link from "next/link";
import { Bell, CheckCheck, LogIn, ShieldAlert } from "lucide-react";
import {
  Button,
  buttonClasses,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  Skeleton,
  useToast,
} from "@/components/ui";
import { useT } from "@/lib/i18n/LanguageContext";
import { useAuth } from "@/lib/auth/AuthContext";
import { fmtDate, useAsync } from "@/lib/hooks";
import { notifications } from "@/lib/services";

export default function NotificationsPage() {
  const { t } = useT();
  const { user } = useAuth();
  const toast = useToast();
  const q = useAsync(
    () => (user ? notifications.list() : Promise.resolve({ items: [], unread_count: 0 })),
    [user?.id]
  );

  async function markOne(id: number) {
    try {
      await notifications.markRead(id);
      q.reload();
    } catch (e) {
      toast("err", (e as Error).message);
    }
  }

  async function markAll() {
    try {
      await notifications.markAllRead();
      toast("ok", t("All notifications marked read"));
      q.reload();
    } catch (e) {
      toast("err", (e as Error).message);
    }
  }

  if (q.error) return <ErrorState message={q.error} onRetry={q.reload} />;
  const items = q.data?.items ?? [];
  const unread = q.data?.unread_count ?? 0;

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHeader
        title={t("Notifications")}
        subtitle={t("Updates on your submitted crisis reports and published alerts matching your preferences.")}
        actions={
          user && unread > 0 ? (
            <Button variant="outline" size="sm" onClick={markAll}>
              <CheckCheck className="h-3.5 w-3.5" /> {t("Mark all read (")}{unread})
            </Button>
          ) : undefined
        }
      />

      {!user ? (
        <Card className="p-6">
          <EmptyState
            icon={<Bell className="h-5 w-5" />}
            title={t("Account required for personal alert inbox")}
            text={t("As a guest, you can still read all live emergency warnings on Public Alerts and track submitted reports with your tracking number and PIN.")}
            action={
              <div className="mt-3 flex flex-wrap justify-center gap-2">
                <Link href="/alerts" className={buttonClasses({ size: "sm", variant: "navy" })}>
                  <ShieldAlert className="h-3.5 w-3.5" /> {t("View Public Alerts")}
                </Link>
                <Link href="/login" className={buttonClasses({ size: "sm", variant: "outline" })}>
                  <LogIn className="h-3.5 w-3.5" /> {t("Sign In / Create Account")}
                </Link>
              </div>
            }
          />
        </Card>
      ) : (
        <Card>
          {q.loading ? (
            <Skeleton className="m-5 h-32" />
          ) : items.length === 0 ? (
            <EmptyState
              icon={<Bell className="h-5 w-5" />}
              title={t("No notifications yet")}
              text={t("When an administrator publishes a district alert or updates one of your crisis reports, it will appear here.")}
            />
          ) : (
            <ul className="divide-y divide-ct-border/70">
              {items.map((n) => (
                <li key={n.id} className="flex flex-wrap items-start justify-between gap-3 p-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-ct-muted">
                      <span className="capitalize">{n.kind}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{fmtDate(n.created_at)}</span>
                      {!n.read && (
                        <span className="font-semibold text-cyan-700 dark:text-[#21C7D9]">
                          {t("· Unread")}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 font-semibold text-ct-text">{n.title}</p>
                    <p className="mt-0.5 text-sm text-ct-secondary">{n.body}</p>
                    {n.link && (
                      <Link
                        href={n.link}
                        className="mt-2 inline-block text-xs font-semibold text-cyan-700 hover:underline dark:text-[#21C7D9]"
                      >
                        {t("Open related section")}
                      </Link>
                    )}
                  </div>
                  {!n.read && (
                    <Button variant="ghost" size="sm" onClick={() => markOne(n.id)}>
                      {t("Mark read")}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </div>
  );
}
