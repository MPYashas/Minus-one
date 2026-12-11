import React, { createContext, useCallback, useContext, useMemo, useState } from "react";
import { CheckCircle2, AlertCircle, Info, X } from "lucide-react";

const ToastContext = createContext(null);

let toastIdCounter = 0;

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);

  const dismiss = useCallback((id) => {
    setToasts((prev) =>
      prev.map((t) => (t.id === id ? { ...t, exiting: true } : t))
    );
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 200);
  }, []);

  const push = useCallback(
    (message, variant = "info", durationMs = 3400) => {
      const id = ++toastIdCounter;
      setToasts((prev) => [...prev.slice(-3), { id, message, variant, exiting: false }]);
      window.setTimeout(() => dismiss(id), durationMs);
      return id;
    },
    [dismiss]
  );

  const api = useMemo(
    () => ({
      success: (msg, ms) => push(msg, "success", ms),
      error: (msg, ms) => push(msg, "error", ms ?? 4600),
      info: (msg, ms) => push(msg, "info", ms),
      dismiss,
    }),
    [push, dismiss]
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        aria-live="polite"
        aria-atomic="true"
        className="pointer-events-none fixed right-5 bottom-5 z-[140] flex max-w-sm flex-col gap-2.5"
      >
        {toasts.map((t) => {
          const Icon =
            t.variant === "success"
              ? CheckCircle2
              : t.variant === "error"
              ? AlertCircle
              : Info;
          const iconColor =
            t.variant === "success"
              ? "text-emerald-300"
              : t.variant === "error"
              ? "text-rose-300"
              : "text-[#A9B8C2]";
          return (
            <div
              key={t.id}
              className={`${
                t.exiting ? "mo-toast-exit" : "mo-toast-enter"
              } mo-glass-hud pointer-events-auto flex items-center gap-3 px-4 py-3 text-sm`}
              role="status"
            >
              <Icon className={`h-4 w-4 shrink-0 ${iconColor}`} strokeWidth={1.9} />
              <span className="flex-1 text-xs font-medium text-[#FFF3E5]">
                {t.message}
              </span>
              <button
                type="button"
                onClick={() => dismiss(t.id)}
                className="cursor-pointer rounded-md p-1 text-[#8295A2] transition-colors hover:bg-[#263744] hover:text-[#FFF3E5]"
                aria-label="Dismiss notification"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    return {
      success: () => {},
      error: () => {},
      info: () => {},
      dismiss: () => {},
    };
  }
  return ctx;
}
