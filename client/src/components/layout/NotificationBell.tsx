"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useLocation } from "wouter";
import { Bell } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAuth } from "@/hooks/useAuth";

type AppNotificationRow = {
  id: number;
  notificationType: string;
  title: string;
  body: string | null;
  ticketId: number | null;
  readAt: string | null;
  createdAt: string;
};

export function NotificationBell() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [, navigate] = useLocation();
  const [open, setOpen] = useState(false);

  const { data: countData } = useQuery<{ count: number }>({
    queryKey: ["/api/notifications/unread-count"],
    queryFn: async () => {
      const res = await fetch("/api/notifications/unread-count", { credentials: "include" });
      if (!res.ok) return { count: 0 };
      return (await res.json()) as { count: number };
    },
    enabled: !!user,
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
  });

  const { data: listData, isFetching } = useQuery<{ data: AppNotificationRow[] }>({
    queryKey: ["/api/notifications"],
    queryFn: async () => {
      const res = await fetch("/api/notifications", { credentials: "include" });
      if (!res.ok) return { data: [] };
      return (await res.json()) as { data: AppNotificationRow[] };
    },
    enabled: !!user && open,
  });

  const readOne = useMutation({
    mutationFn: async (id: number) => {
      const res = await fetch(`/api/notifications/${id}/read`, { method: "POST", credentials: "include" });
      if (!res.ok) throw new Error((await res.text()) || res.statusText);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["/api/notifications/unread-count"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/notifications"] });
    },
  });

  const readAll = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/notifications/read-all", { method: "POST", credentials: "include" });
      if (!res.ok) throw new Error((await res.text()) || res.statusText);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["/api/notifications/unread-count"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/notifications"] });
    },
  });

  if (!user) return null;

  const rawCount = Math.max(0, Number(countData?.count ?? 0));
  const badgeText = rawCount > 99 ? "99+" : rawCount > 0 ? String(rawCount) : null;
  const items = listData?.data ?? [];

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="text-muted-foreground hover:text-foreground relative"
          aria-label={rawCount > 0 ? `Notifications, ${rawCount} unread` : "Notifications"}
        >
          <Bell className="h-5 w-5" />
          {badgeText ? (
            <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-destructive text-[10px] font-semibold text-destructive-foreground flex items-center justify-center tabular-nums leading-none">
              {badgeText}
            </span>
          ) : null}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 max-h-[min(70vh,420px)] overflow-y-auto p-0">
        <div className="px-3 py-2 border-b bg-muted/30 text-xs font-semibold text-foreground">Notifications</div>
        {isFetching && open ? (
          <div className="px-3 py-6 text-xs text-muted-foreground text-center">Loading…</div>
        ) : items.length === 0 ? (
          <div className="px-3 py-6 text-xs text-muted-foreground text-center">No notifications yet.</div>
        ) : (
          items.map((n) => (
            <DropdownMenuItem
              key={n.id}
              className="flex flex-col items-start gap-0.5 cursor-pointer rounded-none border-b last:border-b-0 py-3 px-3 whitespace-normal focus:bg-muted/50"
              onClick={() => {
                void readOne.mutate(n.id);
                if (n.ticketId != null) navigate(`/tickets/${n.ticketId}`);
                setOpen(false);
              }}
            >
              <div className="flex w-full items-start justify-between gap-2">
                <span className="text-xs font-medium leading-snug">{n.title}</span>
                {!n.readAt ? (
                  <span className="shrink-0 h-2 w-2 rounded-full bg-primary mt-1" aria-hidden />
                ) : null}
              </div>
              {n.body ? <p className="text-[11px] text-muted-foreground leading-snug">{n.body}</p> : null}
              <span className="text-[10px] text-muted-foreground tabular-nums">
                {new Date(n.createdAt).toLocaleString()}
              </span>
            </DropdownMenuItem>
          ))
        )}
        {items.length > 0 ? (
          <>
            <DropdownMenuSeparator className="my-0" />
            <div className="p-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="w-full h-8 text-xs"
                disabled={readAll.isPending || rawCount === 0}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  readAll.mutate();
                }}
              >
                Mark all as read
              </Button>
            </div>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
