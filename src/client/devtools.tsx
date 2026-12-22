import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ReactQueryDevtoolsPanel } from "@tanstack/react-query-devtools";
import { TanStackRouterDevtoolsPanel } from "@tanstack/react-router-devtools";
import type { AppRouter } from "./router";

type Tab = "query" | "router";

const tabs: { id: Tab; label: string }[] = [
  { id: "query", label: "Query" },
  { id: "router", label: "Router" },
];

/**
 * Vereinte Dev-Console: ein Balken mit Tabs, der entweder die Query- oder
 * die Router-DevTools als Panel einbettet (beide ohne eigenen Toggle-Button).
 */
export function DevConsole({ router }: { router: AppRouter }) {
  const { t } = useTranslation();
  // Standard zu: nur die schmale Kopfzeile ist sichtbar; die DevTools-
  // Panels werden erst beim Öffnen gemountet.
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>("query");

  return (
    <div
      style={{
        position: "fixed",
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 99999,
        height: open ? "45vh" : "auto",
        display: "flex",
        flexDirection: "column",
        background: "#16161d",
        boxShadow: "0 -2px 12px rgb(0 0 0 / 0.35)",
        fontFamily:
          "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 4,
          padding: "4px 10px",
          background: "#101016",
          color: "#e6e6ef",
          fontSize: 12,
        }}
      >
        <span style={{ fontWeight: 700, marginRight: 8 }}>
          TanStack DevTools
        </span>
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => {
              setTab(t.id);
              setOpen(true);
            }}
            style={{
              border: 0,
              borderRadius: 4,
              padding: "2px 10px",
              cursor: "pointer",
              fontSize: 12,
              background: tab === t.id && open ? "#f4b000" : "transparent",
              color: tab === t.id && open ? "#000" : "#9a9ab0",
              fontWeight: tab === t.id && open ? 700 : 400,
            }}
          >
            {t.label}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-label={t(open ? "devtools.close" : "devtools.open")}
          style={{
            marginLeft: "auto",
            border: 0,
            background: "transparent",
            color: "#e6e6ef",
            cursor: "pointer",
            fontSize: 14,
          }}
        >
          {open ? `▾ ${t("devtools.close")}` : `▴ ${t("devtools.open")}`}
        </button>
      </div>
      {open && (
        <div style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
          {tab === "query" ? <ReactQueryDevtoolsPanel /> : <TanStackRouterDevtoolsPanel router={router} />}
        </div>
      )}
    </div>
  );
}