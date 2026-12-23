import {
  createContext,
  useContext,
  useCallback,
  useRef,
  useState,
  useMemo,
  type ReactNode,
} from "react";
import { useNotifications } from "./NotificationsContext";
import { apiFetch } from "../lib/apiClient";

export interface SourceRef {
  section: string;
  page: number;
  quote: string;
}

export type SourceRefsMap = Record<string, SourceRef>;

export type JobStatus = "loading" | "ready" | "error";

interface JobEntry {
  status: JobStatus;
  data?: SourceRefsMap;
  error?: string;
}

interface SourceRefsContextValue {
  jobs: Map<string, JobEntry>;
  activeJobs: { planNumber: string; status: JobStatus }[];
  triggerablePlan: string | null;
  setTriggerablePlan: (planNumber: string | null) => void;
  triggerSourceRefs: (planNumber: string) => void;
  fetchCachedSourceRefs: (planNumber: string) => void;
  getSourceRefs: (planNumber: string) => SourceRefsMap | undefined;
  getJobStatus: (planNumber: string) => JobStatus | undefined;
}

const SourceRefsContext = createContext<SourceRefsContextValue | null>(null);

const POLL_INTERVAL_MS = 3000;

export function SourceRefsProvider({
  children,
  onShowInsights,
}: {
  children: ReactNode;
  onShowInsights?: (planNumber: string) => void;
}) {
  const [jobs, setJobs] = useState<Map<string, JobEntry>>(new Map());
  const [triggerablePlan, setTriggerablePlan] = useState<string | null>(null);
  const pollTimers = useRef<Map<string, ReturnType<typeof setInterval>>>(new Map());
  const { notify } = useNotifications();
  const onShowInsightsRef = useRef(onShowInsights);
  onShowInsightsRef.current = onShowInsights;

  const stopPolling = useCallback((planNumber: string) => {
    const timer = pollTimers.current.get(planNumber);
    if (timer) {
      clearInterval(timer);
      pollTimers.current.delete(planNumber);
    }
  }, []);

  const notifySourceRefs = useCallback(
    (planNumber: string, status: "loading" | "ready" | "error", message: string) => {
      const notifStatus = status === "ready" ? "success" as const : status;
      notify(notifStatus, message, {
        id: `source-refs-${planNumber}`,
        planNumber,
        action: status === "ready"
          ? { label: "הצג", onClick: () => onShowInsightsRef.current?.(planNumber) }
          : undefined,
      });
    },
    [notify],
  );

  const pollForResult = useCallback((planNumber: string) => {
    const timer = setInterval(async () => {
      try {
        const res = await apiFetch(`/api/source-refs/${encodeURIComponent(planNumber)}`);
        const json = await res.json();

        if (json.status === "ready" && json.data) {
          stopPolling(planNumber);
          setJobs((prev) => {
            const next = new Map(prev);
            next.set(planNumber, { status: "ready", data: json.data });
            return next;
          });
          notifySourceRefs(planNumber, "ready", `מקורות נמצאו`);
        } else if (json.status === "error") {
          stopPolling(planNumber);
          setJobs((prev) => {
            const next = new Map(prev);
            next.set(planNumber, { status: "error", error: json.error });
            return next;
          });
          notifySourceRefs(planNumber, "error", `שגיאה בחיפוש מקורות: ${json.error}`);
        }
      } catch {
        // Network error — keep polling
      }
    }, POLL_INTERVAL_MS);
    pollTimers.current.set(planNumber, timer);
  }, [stopPolling, notifySourceRefs]);

  const triggerSourceRefs = useCallback(async (planNumber: string) => {
    const current = jobs.get(planNumber);
    if (current?.status === "loading" || current?.status === "ready") return;

    setJobs((prev) => {
      const next = new Map(prev);
      next.set(planNumber, { status: "loading" });
      return next;
    });

    notifySourceRefs(planNumber, "loading", `מחפש מקורות...`);

    try {
      const res = await apiFetch(`/api/source-refs/${encodeURIComponent(planNumber)}`, { method: "POST" });
      const json = await res.json();

      if (json.status === "ready" && json.data) {
        setJobs((prev) => {
          const next = new Map(prev);
          next.set(planNumber, { status: "ready", data: json.data });
          return next;
        });
        notifySourceRefs(planNumber, "ready", `מקורות נמצאו`);
      } else {
        pollForResult(planNumber);
      }
    } catch (err: any) {
      setJobs((prev) => {
        const next = new Map(prev);
        next.set(planNumber, { status: "error", error: err?.message ?? "Network error" });
        return next;
      });
      notifySourceRefs(planNumber, "error", `שגיאה: ${err?.message ?? "Network error"}`);
    }
  }, [jobs, pollForResult, notifySourceRefs]);

  const fetchCachedSourceRefs = useCallback(async (planNumber: string) => {
    const current = jobs.get(planNumber);
    if (current) return;

    try {
      const res = await apiFetch(`/api/source-refs/${encodeURIComponent(planNumber)}`);
      const json = await res.json();
      if (json.status === "ready" && json.data) {
        setJobs((prev) => {
          const next = new Map(prev);
          next.set(planNumber, { status: "ready", data: json.data });
          return next;
        });
      }
    } catch {
      // Silent — don't show errors for background check
    }
  }, [jobs]);

  const getSourceRefs = useCallback((planNumber: string) => {
    return jobs.get(planNumber)?.data;
  }, [jobs]);

  const getJobStatus = useCallback((planNumber: string) => {
    return jobs.get(planNumber)?.status;
  }, [jobs]);

  const activeJobs = useMemo(() => {
    const result: { planNumber: string; status: JobStatus }[] = [];
    jobs.forEach((entry, planNumber) => {
      result.push({ planNumber, status: entry.status });
    });
    return result;
  }, [jobs]);

  return (
    <SourceRefsContext.Provider
      value={{ jobs, activeJobs, triggerablePlan, setTriggerablePlan, triggerSourceRefs, fetchCachedSourceRefs, getSourceRefs, getJobStatus }}
    >
      {children}
    </SourceRefsContext.Provider>
  );
}

export function useSourceRefs() {
  const ctx = useContext(SourceRefsContext);
  if (!ctx) throw new Error("useSourceRefs must be used within SourceRefsProvider");
  return ctx;
}
