"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "@/lib/api-client";

type Job = {
  id: string;
  taskId: string;
  type: string;
  queue: string;
  status: "pending" | "queued" | "processing" | "completed" | "failed" | "retrying" | "cancelled";
  progress: number;
  resultSummary: string | null;
  error: string | null;
  retryCount: number;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
};

const activeStatuses = new Set<Job["status"]>(["pending", "queued", "processing", "retrying"]);

function formatTime(value: string | null) {
  return value ? new Date(value).toLocaleString() : "—";
}

export function AdminBackgroundJobs({ canCreate }: { canCreate: boolean }) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const controllerRef = useRef<AbortController | null>(null);

  const loadJobs = useCallback(async (manual = false) => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    if (manual) setRefreshing(true);
    try {
      const response = await apiFetch("/admin/jobs?page=1&page_size=30", {
        timeoutMs: 8_000,
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8_000)]),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        jobs?: Job[];
        detail?: string;
        error?: { message?: string };
      };
      if (!response.ok) {
        throw new Error(
          payload.error?.message ??
            payload.detail ??
            `Jobs could not be loaded (HTTP ${response.status}).`,
        );
      }
      if (!Array.isArray(payload.jobs)) throw new Error("The jobs response was invalid.");
      if (controller.signal.aborted) return;
      setJobs(payload.jobs);
      setError("");
    } catch (reason) {
      if (controller.signal.aborted) return;
      setError(reason instanceof Error ? reason.message : "Jobs could not be loaded.");
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadJobs(), 0);
    return () => {
      window.clearTimeout(timer);
      controllerRef.current?.abort();
    };
  }, [loadJobs]);

  const hasActiveJobs = jobs.some((job) => activeStatuses.has(job.status));
  useEffect(() => {
    if (!hasActiveJobs) return;
    const timer = window.setInterval(() => void loadJobs(), 10_000);
    return () => window.clearInterval(timer);
  }, [hasActiveJobs, loadJobs]);

  const enqueueCacheRefresh = async () => {
    setCreating(true);
    setError("");
    try {
      const response = await apiFetch("/admin/jobs", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ type: "cache.invalidate_images" }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        detail?: string;
        error?: { message?: string };
      };
      if (!response.ok) {
        throw new Error(
          body.error?.message ??
            body.detail ??
            `The cache refresh could not be queued (HTTP ${response.status}).`,
        );
      }
      await loadJobs();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The cache refresh could not be queued.");
    } finally {
      setCreating(false);
    }
  };

  return (
    <section className="rounded-2xl border border-[var(--color-border-warm)] bg-white/70 p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-[#051838]">Background jobs</h2>
          <p className="mt-1 text-sm text-slate-600">
            Track worker tasks and retry state. Active jobs refresh every 10 seconds.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={refreshing || loading}
            onClick={() => void loadJobs(true)}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-[#051838] hover:bg-slate-50 disabled:opacity-50"
          >
            {refreshing ? "Refreshing..." : "Refresh"}
          </button>
          {canCreate ? (
            <button
              type="button"
              disabled={creating}
              onClick={() => void enqueueCacheRefresh()}
              className="rounded-lg bg-[#051838] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              {creating ? "Queueing..." : "Refresh image cache"}
            </button>
          ) : null}
        </div>
      </div>
      {error ? (
        <div
          role="alert"
          className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadJobs(true)}
            className="rounded border border-red-300 px-3 py-1 text-xs font-medium text-red-800 hover:bg-red-100"
          >
            Retry
          </button>
        </div>
      ) : null}
      {loading ? (
        <p role="status" className="mt-5 text-sm text-slate-600">
          Loading jobs...
        </p>
      ) : null}
      {!loading && !error && jobs.length === 0 ? (
        <p className="mt-5 text-sm text-slate-600">No background jobs have been recorded.</p>
      ) : null}
      {jobs.length > 0 ? (
        <div className="mt-5 overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
              <tr>
                <th className="py-3 pr-4">Job</th>
                <th className="py-3 pr-4">Status</th>
                <th className="py-3 pr-4">Progress</th>
                <th className="py-3 pr-4">Created</th>
                <th className="py-3 pr-4">Started</th>
                <th className="py-3">Completed</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {jobs.map((job) => (
                <tr key={job.id} className="align-top">
                  <td className="py-3 pr-4">
                    <strong className="text-[#051838]">{job.type}</strong>
                    <div className="mt-1 break-all text-xs text-slate-500">{job.id}</div>
                    <div className="mt-1 text-xs text-slate-500">
                      Queue: {job.queue} · Retries: {job.retryCount}
                    </div>
                    {job.error ? <p className="mt-1 text-xs text-red-700">{job.error}</p> : null}
                    {job.resultSummary ? (
                      <p className="mt-1 text-xs text-slate-600">{job.resultSummary}</p>
                    ) : null}
                  </td>
                  <td className="py-3 pr-4 capitalize">{job.status}</td>
                  <td className="py-3 pr-4">{job.progress}%</td>
                  <td className="py-3 pr-4">{formatTime(job.createdAt)}</td>
                  <td className="py-3 pr-4">{formatTime(job.startedAt)}</td>
                  <td className="py-3">{formatTime(job.completedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
