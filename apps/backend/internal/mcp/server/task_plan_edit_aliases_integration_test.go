package mcp

import (
	"context"
	"testing"

	"github.com/kandev/kandev/internal/task/service"
	"github.com/stretchr/testify/require"
)

func TestEditTaskPlanArguments(t *testing.T) {
	const original = "alpha\nbeta\n"
	tests := []struct {
		name        string
		args        func(version string) map[string]interface{}
		wantContent string
		wantError   string
	}{
		{
			name: "Edit-tool names are accepted as aliases",
			args: func(v string) map[string]interface{} {
				return map[string]interface{}{"expected_version": v, "old_string": "beta", "new_string": "gamma"}
			},
			wantContent: "alpha\ngamma\n",
		},
		{
			name: "expected_version omitted applies against the live plan",
			args: func(string) map[string]interface{} {
				return map[string]interface{}{"old_text": "beta", "new_text": "gamma"}
			},
			wantContent: "alpha\ngamma\n",
		},
		{
			name: "explicit stale expected_version still conflicts",
			args: func(string) map[string]interface{} {
				return map[string]interface{}{"expected_version": "stale", "old_text": "beta", "new_text": "gamma"}
			},
			wantContent: original,
			wantError:   "version",
		},
		{
			name: "alias and canonical name with different values are rejected",
			args: func(v string) map[string]interface{} {
				return map[string]interface{}{
					"expected_version": v, "old_text": "beta", "old_string": "alpha", "new_text": "gamma",
				}
			},
			wantContent: original,
			wantError:   "old_text and old_string",
		},
		{
			name: "alias and canonical name with the same value are accepted",
			args: func(v string) map[string]interface{} {
				return map[string]interface{}{
					"expected_version": v, "old_text": "beta", "old_string": "beta", "new_text": "gamma",
				}
			},
			wantContent: "alpha\ngamma\n",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			s, svc, _ := newPartialReadMCPFixture(t)
			ctx := context.Background()
			_, err := svc.CreatePlan(ctx, service.CreatePlanRequest{TaskID: partialReadTaskID, Content: original})
			require.NoError(t, err)
			head, err := svc.GetPlanSnapshot(ctx, partialReadTaskID)
			require.NoError(t, err)

			result := callTool(t, s, "edit_task_plan_kandev", tt.args(head.WriteVersion))

			if tt.wantError == "" {
				require.False(t, result.IsError, allText(t, result))
			} else {
				require.True(t, result.IsError)
				require.Contains(t, allText(t, result), tt.wantError)
			}
			head, err = svc.GetPlanSnapshot(ctx, partialReadTaskID)
			require.NoError(t, err)
			require.Equal(t, tt.wantContent, head.Content)
		})
	}
}
