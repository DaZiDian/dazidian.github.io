// site.ts — live content for the public pages (guestbook / friends / stats).
// The static DATA bundle stays as a first-paint fallback; these helpers refresh
// it from the Go API so edits made in the admin console show up immediately.

import { solvePow } from "./pow";

export type SiteMessage = {
  id: string;
  nickname: string;
  content: string;
  date: string;
  status: "approved" | "pending" | "rejected";
  ua?: string;
  ip?: string;
  location?: string;
  email?: string;
  reply?: string;
};

export type FriendLink = {
  id: string;
  name: string;
  url: string;
  desc: string;
  logo: string;
  since?: string;
};

export type FriendApplication = {
  id: string;
  name: string;
  url: string;
  desc: string;
  logo: string;
  email: string;
  message: string;
  date: string;
  status: "pending" | "approved" | "rejected";
  ua?: string;
  ip?: string;
};

export type SiteStats = {
  posts: number;
  messages: number;
  messages_pending: number;
  friends: number;
  apps_pending: number;
  collections: number;
  photos: number;
};

const BASE = "";

function token(): string {
  try {
    const raw = localStorage.getItem("v2_auth");
    if (!raw) return "";
    return JSON.parse(raw).token || "";
  } catch {
    return "";
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  const t = token();
  if (t) headers.set("Authorization", `Bearer ${t}`);
  if (init?.body) headers.set("Content-Type", "application/json");
  const res = await fetch(BASE + path, { ...init, headers });
  const text = await res.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { error: text };
  }
  if (!res.ok) {
    const err = new Error(body?.message || body?.error || `HTTP ${res.status}`);
    (err as any).status = res.status;
    (err as any).code = body?.error;
    throw err;
  }
  return body as T;
}

export async function fetchMessages(): Promise<SiteMessage[]> {
  const data = await request<{ messages: SiteMessage[] }>("/api/go/site/messages");
  return data.messages || [];
}

async function postGated<T>(path: string, payload: Record<string, unknown>): Promise<T> {
  try {
    return await request<T>(path, { method: "POST", body: JSON.stringify(payload) });
  } catch (err: any) {
    if (err?.status !== 428 && err?.status !== 429) throw err;
    const proof = await solvePow();
    return await request<T>(path, { method: "POST", body: JSON.stringify({ ...payload, pow: proof }) });
  }
}

export async function postMessage(input: { nickname?: string; content: string; email?: string }): Promise<SiteMessage> {
  const data = await postGated<{ status: string; message: SiteMessage }>("/api/go/site/messages", input);
  return data.message;
}

export async function reviewMessage(id: string, status: SiteMessage["status"]): Promise<void> {
  await request(`/api/go/site/messages/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify({ status }),
  });
}

export async function deleteMessage(id: string): Promise<void> {
  await request(`/api/go/site/messages/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export async function fetchFriends(): Promise<{ friends: FriendLink[]; recent: FriendApplication[] }> {
  return request<{ friends: FriendLink[]; recent: FriendApplication[] }>("/api/go/site/friends");
}

export async function claimFriend(email: string, url: string): Promise<{ sent: boolean; to?: string }> {
  return request<{ sent: boolean; to?: string }>("/api/go/site/friends/claim", {
    method: "POST",
    body: JSON.stringify({ email, url }),
  });
}

export async function submitFriendApplication(input: {
  name: string;
  url: string;
  desc: string;
  email: string;
  message: string;
}): Promise<void> {
  await postGated("/api/go/site/friends/applications", { ...input });
}

export async function fetchApplications(): Promise<FriendApplication[]> {
  const data = await request<{ applications: FriendApplication[] }>("/api/go/site/applications");
  return data.applications || [];
}

export async function reviewApplication(id: string, action: "approve" | "reject"): Promise<void> {
  await request(`/api/go/site/applications/${encodeURIComponent(id)}/${action}`, { method: "POST" });
}

export async function fetchStats(): Promise<SiteStats> {
  return request<SiteStats>("/api/go/site/stats");
}

export type LikeRecord = { id: string; email: string; kind: string; target: string; at: string };

export async function fetchMyApplications(): Promise<FriendApplication[]> {
  const data = await request<{ applications: FriendApplication[] }>("/api/go/site/applications/mine");
  return data.applications || [];
}

export async function fetchLikeState(kind: "photo" | "post"): Promise<{ counts: Record<string, number>; mine: string[] }> {
  const data = await request<{ counts: Record<string, number>; mine: string[] }>(`/api/go/site/likes?kind=${kind}`);
  return { counts: data.counts || {}, mine: data.mine || [] };
}

export async function toggleLike(kind: "photo" | "post", target: string): Promise<{ liked: boolean; count: number }> {
  return request<{ liked: boolean; count: number }>("/api/go/site/likes", {
    method: "POST",
    body: JSON.stringify({ kind, target }),
  });
}

export async function fetchMyLikes(): Promise<LikeRecord[]> {
  const data = await request<{ likes: LikeRecord[] }>("/api/go/site/likes/mine");
  return data.likes || [];
}

export type FriendHealth = {
  url: string;
  status: number;
  latency_ms: number;
  ok: boolean;
  error?: string;
  checked_at: string;
};

export type FriendHealthReport = {
  items: FriendHealth[];
  checked_at: string;
  interval_seconds: number;
  running: boolean;
};

/** 拉取友链健康状态（后端每 5 分钟主动探测一次） */
export async function fetchFriendsHealth(): Promise<FriendHealthReport> {
  return request<FriendHealthReport>("/api/go/site/friends/health");
}

