import { ChunkLoading } from "@/components/chunk-loading";
import dynamic from "@/lib/routing/client-dynamic";

// The tiptap and markdown graph behind the prompt editor loads when an editor
// mounts, not with the dialogs that may show one. `ref` passes through as a prop.
export const TaskPromptReferenceEditor = dynamic(
  () =>
    import("@/components/task-prompt-reference-editor").then((m) => m.TaskPromptReferenceEditor),
  { loading: () => <ChunkLoading compact /> },
);
