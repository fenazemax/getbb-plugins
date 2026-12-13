import { useCallback, useEffect, useState } from "react";
import {
  definePluginApp,
  experimental_CollapsibleStackCard as CollapsibleStackCard,
  useComposer,
  useRealtime,
  useRpc,
} from "@get-bb/plugin-sdk/app";
import type { rpcContract, Todo } from "./server";
import { Checkbox } from "@/components/ui/checkbox";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

function TodoStatusControl({
  todo,
  onToggle,
}: {
  todo: Todo;
  onToggle: () => void;
}) {
  if (todo.status === "in_progress") {
    return (
      <Icon
        name="Spinner"
        className="size-4 shrink-0 animate-spin text-primary"
      />
    );
  }
  if (todo.status === "failed") {
    return (
      <Icon name="AlertTriangle" className="size-4 shrink-0 text-destructive" />
    );
  }
  if (todo.status === "skipped") {
    return (
      <Icon name="Minus" className="size-4 shrink-0 text-muted-foreground" />
    );
  }
  return (
    <Checkbox
      checked={todo.status === "done"}
      onCheckedChange={() => onToggle()}
      aria-label={`Toggle "${todo.title}"`}
    />
  );
}

function ThreadTodosBanner() {
  const { scope } = useComposer();
  return scope.kind === "thread" ? (
    <ThreadTodosCard threadId={scope.threadId} />
  ) : null;
}

function ThreadTodosCard({ threadId }: { threadId: string }) {
  const rpc = useRpc<typeof rpcContract>();
  const [todos, setTodos] = useState<Todo[] | null>(null);

  const refetch = useCallback(() => {
    rpc.call("todos_list", { threadId }).then(
      (result) => {
        setTodos(result.todos);
      },
      () => {
        // Keep last known state on transient RPC failure.
      },
    );
  }, [rpc, threadId]);

  useEffect(() => {
    setTodos(null);
    refetch();
  }, [refetch]);

  useRealtime("todos-changed", (payload) => {
    if (
      payload !== null &&
      typeof payload === "object" &&
      "threadId" in payload &&
      (payload as { threadId?: unknown }).threadId !== threadId
    ) {
      return;
    }
    refetch();
  });

  if (todos === null || todos.length === 0) {
    return null;
  }

  const doneCount = todos.filter((t) => t.status === "done").length;
  const inProgress = todos.find((t) => t.status === "in_progress");
  const isActive = todos.some(
    (t) => t.status === "in_progress" || t.status === "pending",
  );
  const title = inProgress
    ? `Tasks ${doneCount}/${todos.length} · ${inProgress.title}`
    : `Tasks ${doneCount}/${todos.length}`;

  return (
    <CollapsibleStackCard
      label="Tasks"
      title={title}
      icon="ListTodo"
      isActive={isActive}
      dismiss={{
        label: "Clear tasks",
        failureMessage: "Failed to clear tasks.",
        onDismiss: async () => {
          await rpc.call("todos_clear", { threadId });
          setTodos([]);
        },
      }}
    >
      <ul className="space-y-1.5 px-3 py-2 text-sm">
        {todos.map((todo) => (
          <li key={todo.id} className="flex items-center gap-2.5">
            <TodoStatusControl
              todo={todo}
              onToggle={() => {
                rpc
                  .call("todos_toggle", { threadId, id: todo.id })
                  .then((res) => setTodos(res.todos));
              }}
            />
            <span
              className={cn(
                "min-w-0 flex-1 truncate",
                (todo.status === "done" || todo.status === "skipped") &&
                  "text-muted-foreground line-through",
                todo.status === "in_progress" && "font-medium text-foreground",
                todo.status === "failed" && "text-destructive",
              )}
            >
              {todo.title}
            </span>
          </li>
        ))}
      </ul>
    </CollapsibleStackCard>
  );
}

export default definePluginApp((app) => {
  app.composer.customize({
    id: "thread-todos",
    scopes: ["thread"],
    banners: [{ id: "thread-todos", chrome: "bare", component: ThreadTodosBanner }],
  });
});
