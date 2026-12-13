import { randomUUID } from "node:crypto";
import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";

export const todoStatusSchema = z.enum([
  "pending",
  "in_progress",
  "done",
  "skipped",
  "failed",
]);
export type TodoStatus = z.infer<typeof todoStatusSchema>;

export const todoSchema = z.object({
  id: z.string(),
  title: z.string(),
  status: todoStatusSchema,
});
export type Todo = z.infer<typeof todoSchema>;

const setInputItemSchema = z.union([
  z.string().trim().min(1).max(240),
  z.object({
    id: z.string().optional(),
    title: z.string().trim().min(1).max(240),
    status: todoStatusSchema.optional(),
  }),
]);

export const rpcContract = defineRpcContract({
  todos_list: {
    input: z.object({ threadId: z.string().min(1) }),
    output: z.object({ todos: z.array(todoSchema) }),
  },
  todos_toggle: {
    input: z.object({ threadId: z.string().min(1), id: z.string().min(1) }),
    output: z.object({ todos: z.array(todoSchema) }),
  },
  todos_clear: {
    input: z.object({ threadId: z.string().min(1) }),
    output: z.object({ cleared: z.boolean() }),
  },
});

const TODOS_CHANGED = "todos-changed";

function kvKey(threadId: string): string {
  return `todos:${threadId}`;
}

export default async function plugin(bb: BbPluginApi) {
  bb.log.info("thread-todos loaded");

  async function readTodos(threadId: string): Promise<Todo[]> {
    return (await bb.storage.kv.get<Todo[]>(kvKey(threadId))) ?? [];
  }

  async function writeTodos(threadId: string, todos: Todo[]): Promise<void> {
    await bb.storage.kv.set(kvKey(threadId), todos);
    bb.realtime.publish(TODOS_CHANGED, { threadId, count: todos.length });
  }

  async function clearTodos(threadId: string): Promise<void> {
    await bb.storage.kv.delete(kvKey(threadId));
    bb.realtime.publish(TODOS_CHANGED, { threadId, count: 0 });
  }

  bb.rpc.register(rpcContract, {
    todos_list: async ({ threadId }) => ({
      todos: await readTodos(threadId),
    }),
    todos_toggle: async ({ threadId, id }) => {
      const todos = await readTodos(threadId);
      const item = todos.find((t) => t.id === id);
      if (item) {
        item.status = item.status === "done" ? "pending" : "done";
        await writeTodos(threadId, todos);
      }
      return { todos };
    },
    todos_clear: async ({ threadId }) => {
      await clearTodos(threadId);
      return { cleared: true };
    },
  });

  const usage = [
    "Usage:",
    "  bb thread-todos set '<json-array>' [--thread <id>] [--json]",
    "  bb thread-todos list [--thread <id>] [--json]",
    "  bb thread-todos add <title> [--status <pending|in_progress|done|skipped|failed>] [--thread <id>] [--json]",
    "  bb thread-todos update <id-or-1based-index> <status> [--thread <id>] [--json]",
    "  bb thread-todos clear [--thread <id>] [--json]",
  ].join("\n");

  function statusMark(status: TodoStatus): string {
    switch (status) {
      case "done":
        return "x";
      case "in_progress":
        return "~";
      case "skipped":
        return "-";
      case "failed":
        return "!";
      default:
        return " ";
    }
  }

  function formatTodo(todo: Todo, index: number): string {
    return `${index + 1}. [${statusMark(todo.status)}] (${todo.id}) ${todo.title}`;
  }

  function parseFlags(argv: string[]) {
    let json = false;
    let threadArg: string | undefined;
    let statusArg: string | undefined;
    const positional: string[] = [];

    for (let i = 0; i < argv.length; i += 1) {
      const arg = argv[i];
      if (arg === "--json") {
        json = true;
      } else if (arg === "--thread" && i + 1 < argv.length) {
        threadArg = argv[++i];
      } else if (arg === "--status" && i + 1 < argv.length) {
        statusArg = argv[++i];
      } else {
        positional.push(arg);
      }
    }
    return { json, threadArg, statusArg, positional };
  }

  bb.cli.register({
    name: "thread-todos",
    summary: "Manage per-thread task checklists shown above the BB composer",
    commands: [
      {
        name: "set",
        summary: "Replace the current thread's todo list from a JSON array",
        usage: "bb thread-todos set '<json-array>' [--thread <id>] [--json]",
      },
      {
        name: "list",
        summary: "List todos for the current thread",
        usage: "bb thread-todos list [--thread <id>] [--json]",
      },
      {
        name: "add",
        summary: "Add a todo to the current thread",
        usage: "bb thread-todos add <title> [--status <status>] [--thread <id>] [--json]",
      },
      {
        name: "update",
        summary: "Update a todo status by id or 1-based index",
        usage: "bb thread-todos update <id-or-index> <status> [--thread <id>] [--json]",
      },
      {
        name: "clear",
        summary: "Clear the current thread's todo list",
        usage: "bb thread-todos clear [--thread <id>] [--json]",
      },
    ],
    async run(argv, ctx) {
      const { json, threadArg, statusArg, positional } = parseFlags(argv);
      const [command, ...args] = positional;

      if (command === undefined || command === "help" || command === "--help") {
        return { exitCode: 0, stdout: usage };
      }

      const threadId = threadArg ?? ctx.threadId;
      if (!threadId) {
        return {
          exitCode: 1,
          stderr: "Missing thread id. Run inside a BB thread or pass --thread <id>.",
        };
      }

      const reply = (value: unknown, text: string) => ({
        exitCode: 0,
        stdout: json ? JSON.stringify(value) : text,
      });

      switch (command) {
        case "list": {
          const todos = await readTodos(threadId);
          return reply(
            todos,
            todos.length === 0
              ? "No thread todos."
              : todos.map(formatTodo).join("\n"),
          );
        }
        case "set": {
          if (args.length === 0) {
            return { exitCode: 1, stderr: usage };
          }
          const rawJoined = args.join(" ").trim();
          let todos: Todo[];
          if (rawJoined.startsWith("[")) {
            let parsedJson: unknown;
            try {
              parsedJson = JSON.parse(rawJoined);
            } catch (err) {
              return {
                exitCode: 1,
                stderr: `Invalid JSON: ${err instanceof Error ? err.message : String(err)}`,
              };
            }
            const parsed = z.array(setInputItemSchema).safeParse(parsedJson);
            if (!parsed.success) {
              return {
                exitCode: 1,
                stderr: `Invalid todo list: ${parsed.error.message}`,
              };
            }
            todos = parsed.data.map((item) =>
              typeof item === "string"
                ? { id: randomUUID().slice(0, 8), title: item, status: "pending" }
                : {
                    id: item.id?.trim() || randomUUID().slice(0, 8),
                    title: item.title,
                    status: item.status ?? "pending",
                  },
            );
          } else {
            // Shell-friendly format: "done:Title" or "in_progress:Title" or "Title"
            todos = args.map((entry) => {
              const colonIdx = entry.indexOf(":");
              if (colonIdx > 0) {
                const maybeStatus = entry.slice(0, colonIdx);
                const parsedStatus = todoStatusSchema.safeParse(maybeStatus);
                if (parsedStatus.success) {
                  return {
                    id: randomUUID().slice(0, 8),
                    title: entry.slice(colonIdx + 1).trim(),
                    status: parsedStatus.data,
                  };
                }
              }
              return {
                id: randomUUID().slice(0, 8),
                title: entry.trim(),
                status: "pending" as const,
              };
            }).filter((t) => t.title.length > 0);
          }
          await writeTodos(threadId, todos);
          return reply(
            todos,
            todos.length === 0
              ? "Cleared thread todos."
              : todos.map(formatTodo).join("\n"),
          );
        }
        case "add": {
          const title = args.join(" ").trim();
          if (!title) return { exitCode: 1, stderr: usage };
          const status = statusArg
            ? todoStatusSchema.safeParse(statusArg)
            : { success: true as const, data: "pending" as const };
          if (!status.success) {
            return { exitCode: 1, stderr: `Invalid status: ${statusArg}` };
          }
          const todos = await readTodos(threadId);
          const todo: Todo = {
            id: randomUUID().slice(0, 8),
            title,
            status: status.data,
          };
          todos.push(todo);
          await writeTodos(threadId, todos);
          return reply(todo, `Added ${formatTodo(todo, todos.length - 1)}`);
        }
        case "update": {
          const [target, nextStatusRaw] = args;
          if (!target || !nextStatusRaw) return { exitCode: 1, stderr: usage };
          const status = todoStatusSchema.safeParse(nextStatusRaw);
          if (!status.success) {
            return { exitCode: 1, stderr: `Invalid status: ${nextStatusRaw}` };
          }
          const todos = await readTodos(threadId);
          const idxNum = Number(target);
          const item =
            Number.isInteger(idxNum) && idxNum >= 1 && idxNum <= todos.length
              ? todos[idxNum - 1]
              : todos.find((t) => t.id === target);
          if (!item) {
            return {
              exitCode: 1,
              stderr: `No todo matching "${target}". Run "bb thread-todos list" to inspect.`,
            };
          }
          item.status = status.data;
          await writeTodos(threadId, todos);
          return reply(item, formatTodo(item, todos.indexOf(item)));
        }
        case "clear": {
          await clearTodos(threadId);
          return reply({ cleared: true }, "Cleared thread todos.");
        }
      }

      return { exitCode: 1, stderr: usage };
    },
  });
}
