"use client";
import { useEffect, useRef, useState } from "react";
import { useEditor } from "@/lib/store";
import { Icon, cx } from "../ui";
import { ChatPanel } from "./ChatPanel";
import { Inspector } from "./Inspector";

/** Right side: AI chat (default) and the manual inspector. */
export function RightPanel() {
  const [tab, setTab] = useState<"chat" | "inspect">("chat");
  const selection = useEditor((s) => s.selection);
  const prevSel = useRef(selection);
  // Selecting something on the timeline opens its settings.
  useEffect(() => {
    if (selection && selection !== prevSel.current) setTab("inspect");
    prevSel.current = selection;
  }, [selection]);

  return (
    <aside className="flex w-[360px] shrink-0 flex-col border-l border-ink-800 bg-ink-900">
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-ink-800 px-2">
        {(
          [
            ["chat", "AI Editor", "sparkle"],
            ["inspect", selection ? `Edit ${selection.type}` : "Properties", "wand"],
          ] as const
        ).map(([id, label, icon]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={cx(
              "flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium",
              tab === id ? "bg-ink-700 text-ink-100" : "text-ink-400 hover:text-ink-100",
            )}
          >
            <span className={tab === id && id === "chat" ? "text-volt" : ""}>
              <Icon name={icon} size={13} />
            </span>
            {label}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1">{tab === "chat" ? <ChatPanel /> : <Inspector />}</div>
    </aside>
  );
}
