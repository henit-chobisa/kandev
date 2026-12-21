"use client";

import {
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { IconFileText, IconX } from "@tabler/icons-react";
import { MemoizedMarkdown } from "@/components/shared/memoized-markdown";
import { cn } from "@/lib/utils";
import { StatusIcon, resolveStatus, type TodoDisplayItem } from "./chat/todo-indicator";
import { buildSpecGroups, type SpecGroup } from "./todos-spec-groups";
import type { TaskSpecFiles } from "@/hooks/domains/task/use-task-spec-files";

const MIN_SPLIT = 15;
const MAX_SPLIT = 85;
const KEY_STEP = 5;

const clampSplit = (value: number) => Math.max(MIN_SPLIT, Math.min(MAX_SPLIT, Math.round(value)));

type TodosBySpecProps = {
  todos: TodoDisplayItem[];
  spec: TaskSpecFiles;
  taskId: string | null;
};

/**
 * The Todos tab for a task whose description names a spec folder: todos
 * grouped by the spec file their prefix names. Opening a group splits the
 * pane: its todos above, the file rendered as markdown below, other groups
 * collapsed to one line, and a handle between the halves to resize them.
 */
export function TodosBySpec({ todos, spec, taskId }: TodosBySpecProps) {
  const { t } = useTranslation();
  const groups = useMemo(() => buildSpecGroups(todos, spec.files), [todos, spec.files]);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [split, setSplit] = useState(50);
  const open = groups.find((g) => g.key === openKey && g.file) ?? null;
  const completed = todos.filter((todo) => resolveStatus(todo) === "completed").length;
  const progress = Math.round((completed / todos.length) * 100);
  const folderName = spec.folder.split(/[\\/]/).filter(Boolean).pop() ?? "";
  const toggle = (key: string) => setOpenKey((current) => (current === key ? null : key));
  const splitRef = useRef<HTMLDivElement>(null);

  return (
    <div data-testid="todos-panel" ref={splitRef} className="flex h-full min-h-0 flex-col">
      <div
        className="min-h-0 overflow-y-auto p-3"
        style={{ flex: open ? `${100 - split} 1 0` : "1 1 auto" }}
      >
        <div className="mb-2 flex items-center justify-between text-xs">
          <span className="font-medium text-foreground">{t("task:todos")}</span>
          <span className="text-muted-foreground">
            {t("task:todosCompleted", { completed, total: todos.length })}
          </span>
        </div>
        <div className="mb-3 h-1.5 rounded-full bg-muted/70">
          <div
            className="h-full rounded-full bg-primary/80 transition-[width]"
            style={{ width: `${progress}%` }}
          />
        </div>
        <div className="space-y-1">
          {groups.map((group) => (
            <SpecGroupSection
              key={group.key}
              group={group}
              selected={open?.key === group.key}
              showRows={!open || open.key === group.key}
              onToggle={() => toggle(group.key)}
            />
          ))}
        </div>
      </div>
      {open?.file && (
        <>
          <SplitHandle split={split} onSplit={setSplit} containerRef={splitRef} />
          <div
            data-testid="todos-spec-file"
            className="flex min-h-0 flex-col border-t border-border bg-card/40"
            style={{ flex: `${split} 1 0` }}
          >
            <div className="flex items-center gap-2 border-b border-border py-1 pl-3 pr-1">
              <IconFileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate font-mono text-xs">
                {folderName ? `${folderName}/${open.file.name}` : open.file.name}
              </span>
              <button
                type="button"
                aria-label={t("task:todosSpecCloseFile")}
                onClick={() => setOpenKey(null)}
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground max-md:min-h-11 max-md:min-w-11"
              >
                <IconX className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-auto px-4 py-3">
              <div className="markdown-body max-w-3xl text-sm [&>*]:my-2 [&>p]:my-2 [&>ul]:my-2 [&>ol]:my-2 [&_:is(h1,h2,h3)]:font-semibold!">
                <MemoizedMarkdown content={open.file.content} taskId={taskId} />
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function SpecGroupSection({
  group,
  selected,
  showRows,
  onToggle,
}: {
  group: SpecGroup;
  selected: boolean;
  showRows: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const label = groupLabel(group, t);
  const total = group.rows.length;
  return (
    <div data-testid={`todos-spec-group-${group.key}`}>
      {group.file ? (
        <button
          type="button"
          aria-expanded={selected}
          aria-label={t("task:todosSpecOpenFile", { file: group.file.name })}
          onClick={onToggle}
          className={cn(
            "flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-muted/60",
            selected && "bg-muted",
          )}
        >
          <IconFileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <GroupHeaderText label={label} title={group.title} />
          <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
            {group.file.name}
          </span>
          <GroupCount done={group.done} total={total} />
        </button>
      ) : (
        <div className="flex items-center gap-2 px-2 py-1.5 text-xs">
          <span className="h-3.5 w-3.5 shrink-0" />
          <GroupHeaderText label={label} title="" />
          <GroupCount done={group.done} total={total} />
        </div>
      )}
      {showRows && (
        <div className="space-y-1.5 py-1 pl-6 pr-2">
          {group.rows.map((row) => {
            const status = resolveStatus(row.todo);
            return (
              <div key={row.n} className="flex items-start gap-2 text-xs">
                <span className="w-4 shrink-0 text-right tabular-nums text-muted-foreground/60">
                  {row.n}
                </span>
                <StatusIcon status={status} className="mt-0.5 h-3 w-3 shrink-0" />
                <span
                  data-testid="todos-spec-row-text"
                  className={cn(status === "completed" && "line-through text-muted-foreground")}
                >
                  {row.text}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function groupLabel(group: SpecGroup, t: TFunction): string {
  if (group.kind === "core") return t("task:todosSpecCore");
  if (group.kind === "task") return t("task:todosSpecTask", { n: group.taskNumber });
  return t("task:todosSpecOther");
}

function GroupHeaderText({ label, title }: { label: string; title: string }) {
  return (
    <>
      <span className="shrink-0 font-medium text-foreground">{label}</span>
      <span className="min-w-0 flex-1 truncate text-muted-foreground">{title}</span>
    </>
  );
}

function GroupCount({ done, total }: { done: number; total: number }) {
  const all = total > 0 && done === total;
  return (
    <span
      className={cn(
        "min-w-8 shrink-0 text-right tabular-nums",
        all ? "text-green-500" : "text-muted-foreground",
      )}
    >
      {done}/{total}
    </span>
  );
}

function SplitHandle({
  split,
  onSplit,
  containerRef,
}: {
  split: number;
  onSplit: (value: number) => void;
  containerRef: RefObject<HTMLDivElement | null>;
}) {
  const { t } = useTranslation();
  const [dragging, setDragging] = useState(false);
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const box = containerRef.current?.getBoundingClientRect();
    if (!dragging || !box || box.height === 0) return;
    onSplit(clampSplit(((box.bottom - event.clientY) / box.height) * 100));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    onSplit(clampSplit(split + (event.key === "ArrowUp" ? KEY_STEP : -KEY_STEP)));
  };
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-orientation="horizontal"
      aria-label={t("task:todosSpecResize")}
      aria-valuemin={MIN_SPLIT}
      aria-valuemax={MAX_SPLIT}
      aria-valuenow={split}
      data-testid="todos-spec-split-handle"
      onPointerDown={(event) => {
        event.preventDefault();
        event.currentTarget.setPointerCapture?.(event.pointerId);
        setDragging(true);
      }}
      onPointerMove={onPointerMove}
      onPointerUp={() => setDragging(false)}
      onPointerCancel={() => setDragging(false)}
      onKeyDown={onKeyDown}
      className={cn(
        "flex h-2.5 shrink-0 cursor-row-resize touch-none items-center justify-center outline-none focus-visible:ring-1 focus-visible:ring-ring",
        dragging ? "bg-muted" : "bg-muted/50 hover:bg-muted",
      )}
    >
      <span className="h-1 w-11 rounded-full bg-border" />
    </div>
  );
}
