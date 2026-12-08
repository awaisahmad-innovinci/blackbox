"use client";

import { useEffect, useRef } from "react";

export type ToastKind = "success" | "error";

export type ToastRecord = {
  id: number;
  kind: ToastKind;
  message: string;
};

type Listener = (items: ToastRecord[]) => void;

let items: ToastRecord[] = [];
let nextId = 1;
const listeners = new Set<Listener>();

function emit(): void {
  const snapshot = items.slice();
  for (const listener of listeners) listener(snapshot);
}

export function subscribeToasts(listener: Listener): () => void {
  listeners.add(listener);
  listener(items.slice());
  return () => {
    listeners.delete(listener);
  };
}

function push(kind: ToastKind, message: string): void {
  const text = message.trim();
  if (!text) return;
  const id = nextId;
  nextId += 1;
  items = [...items, { id, kind, message: text }].slice(-3);
  emit();
  window.setTimeout(() => {
    items = items.filter((item) => item.id !== id);
    emit();
  }, 5000);
}

export const notify = {
  success(message: string) {
    push("success", message);
  },
  error(message: string) {
    push("error", message);
  },
};

// Electron prefixes errors thrown in the main process; users should only see the real message.
const IPC_PREFIX = /^Error invoking remote method '[^']+': (Error: )?/;

export function toastText(message: unknown): string | null {
  const raw =
    typeof message === "string"
      ? message
      : message instanceof Error
        ? message.message
        : "";
  const text = raw.replace(IPC_PREFIX, "").trim();
  return text.length > 0 ? text : null;
}

function useNotify(message: unknown, kind: ToastKind, muted?: string | null): void {
  const last = useRef<string | null>(null);
  useEffect(() => {
    const text = toastText(message);
    if (!text) {
      last.current = null;
      return;
    }
    if (muted != null && muted === text) return;
    if (last.current === text) return;
    last.current = text;
    if (kind === "error") notify.error(text);
    else notify.success(text);
  }, [message, kind, muted]);
}

export function useNotifyError(
  message: unknown,
  muteRef?: { current: string | null },
): void {
  useNotify(message, "error", muteRef?.current ?? null);
}

export function useNotifySuccess(message: unknown): void {
  useNotify(message, "success");
}

export function useNotifyFeedback(message: unknown): void {
  const last = useRef<string | null>(null);
  useEffect(() => {
    const text = toastText(message);
    if (!text) {
      last.current = null;
      return;
    }
    if (last.current === text) return;
    last.current = text;
    if (/fail|error|could not|unable|invalid|not found/i.test(text)) {
      notify.error(text);
    } else {
      notify.success(text);
    }
  }, [message]);
}
