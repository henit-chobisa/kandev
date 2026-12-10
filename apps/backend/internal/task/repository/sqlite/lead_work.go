package sqlite

import (
	"context"
	"fmt"

	workflowmodels "github.com/kandev/kandev/internal/workflow/models"
)

// HasLeadWithWorkingChildren reports whether any live lead (a non-archived
// task with children) still has a child in a working step: not the
// workflow's final step, not "Waiting for Merge" or "Retired", and not in a
// terminal task state. The keep-awake service holds the Mac awake for it.
func (r *Repository) HasLeadWithWorkingChildren(ctx context.Context) (bool, error) {
	query := `SELECT EXISTS (
		SELECT 1 FROM tasks c
		JOIN tasks p ON p.id = c.parent_id
		JOIN workflow_steps cs ON cs.id = c.workflow_step_id
		WHERE c.archived_at IS NULL AND p.archived_at IS NULL
		  AND c.state NOT IN ('COMPLETED', 'FAILED', 'CANCELLED')
		  AND NOT (` + workflowmodels.FinalStepSQL("cs") + `
		    OR LOWER(TRIM(cs.name)) IN ('waiting for merge', 'retired'))
	)`
	var exists bool
	if err := r.ro.QueryRowContext(ctx, r.ro.Rebind(query)).Scan(&exists); err != nil {
		return false, fmt.Errorf("check leads with working children: %w", err)
	}
	return exists, nil
}
