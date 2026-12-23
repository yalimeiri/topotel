import {
  createContext,
  useContext,
  useCallback,
  useState,
  type ReactNode,
} from "react";

export type NotificationStatus = "success" | "warning" | "error" | "loading";

export interface AppNotification {
  id: string;
  status: NotificationStatus;
  message: string;
  planNumber?: string;
  timestamp: number;
  action?: {
    label: string;
    onClick: () => void;
  };
}

interface NotificationsContextValue {
  notifications: AppNotification[];
  notify: (
    status: NotificationStatus,
    message: string,
    opts?: {
      id?: string;
      planNumber?: string;
      action?: { label: string; onClick: () => void };
    },
  ) => void;
  dismissNotification: (id: string) => void;
}

const NotificationsContext = createContext<NotificationsContextValue | null>(null);

const MAX_NOTIFICATIONS = 8;

let counter = 0;

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const [notifications, setNotifications] = useState<AppNotification[]>([]);

  const notify = useCallback(
    (
      status: NotificationStatus,
      message: string,
      opts?: {
        id?: string;
        planNumber?: string;
        action?: { label: string; onClick: () => void };
      },
    ) => {
      const id = opts?.id ?? `notif-${++counter}-${Date.now()}`;

      setNotifications((prev) => {
        const idx = prev.findIndex((n) => n.id === id);
        if (idx !== -1) {
          return prev.map((n) =>
            n.id === id
              ? { ...n, status, message, timestamp: Date.now(), action: opts?.action, planNumber: opts?.planNumber ?? n.planNumber }
              : n,
          );
        }
        const entry: AppNotification = {
          id,
          status,
          message,
          planNumber: opts?.planNumber,
          timestamp: Date.now(),
          action: opts?.action,
        };
        return [...prev.slice(-(MAX_NOTIFICATIONS - 1)), entry];
      });
    },
    [],
  );

  const dismissNotification = useCallback((id: string) => {
    setNotifications((prev) => prev.filter((n) => n.id !== id));
  }, []);

  return (
    <NotificationsContext.Provider value={{ notifications, notify, dismissNotification }}>
      {children}
    </NotificationsContext.Provider>
  );
}

export function useNotifications() {
  const ctx = useContext(NotificationsContext);
  if (!ctx) throw new Error("useNotifications must be used within NotificationsProvider");
  return ctx;
}
