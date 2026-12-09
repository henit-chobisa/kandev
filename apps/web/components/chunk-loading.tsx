import { useTranslation } from "react-i18next";
import { Spinner } from "@kandev/ui/spinner";
import { cn } from "@kandev/ui/utils";

/** Placeholder for a lazily loaded component while its chunk loads. */
export function ChunkLoading({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation();
  return (
    <div
      role="status"
      aria-label={t("common:loadingIndicatorLabel")}
      data-testid="chunk-loading"
      className={cn(
        "flex w-full items-center justify-center text-muted-foreground",
        compact ? "min-h-8 py-2" : "h-full min-h-24",
      )}
    >
      <Spinner aria-hidden="true" />
    </div>
  );
}
