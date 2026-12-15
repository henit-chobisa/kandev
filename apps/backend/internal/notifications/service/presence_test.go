package service

import (
	"context"
	"testing"
	"time"

	"go.uber.org/zap"

	"github.com/kandev/kandev/internal/common/logger"
	"github.com/kandev/kandev/internal/notifications/models"
)

func TestPresenceActive(t *testing.T) {
	base := time.Date(2026, 12, 15, 9, 0, 0, 0, time.UTC)
	cases := []struct {
		name      string
		heartbeat bool
		elapsed   time.Duration
		want      bool
	}{
		{name: "no heartbeat", heartbeat: false, want: false},
		{name: "fresh heartbeat", heartbeat: true, elapsed: 30 * time.Second, want: true},
		{name: "just inside the window", heartbeat: true, elapsed: PresenceActiveWindow - time.Second, want: true},
		{name: "stale at the boundary", heartbeat: true, elapsed: PresenceActiveWindow, want: false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			now := base
			p := NewPresence()
			p.now = func() time.Time { return now }
			if tc.heartbeat {
				p.Touch("u1")
			}
			now = base.Add(tc.elapsed)
			if got := p.Active("u1"); got != tc.want {
				t.Fatalf("Active = %v, want %v", got, tc.want)
			}
			if p.Active("someone-else") {
				t.Fatal("a heartbeat must only mark its own user active")
			}
		})
	}
}

func TestDispatchProviderPresenceFilter(t *testing.T) {
	cases := []struct {
		name     string
		active   bool
		provider models.ProviderType
		event    string
		wantSent bool
	}{
		{name: "web push skipped while active", active: true, provider: models.ProviderTypeWebPush, event: EventTaskDone, wantSent: false},
		{name: "web push question skipped while active", active: true, provider: models.ProviderTypeWebPush, event: EventTaskSessionClarificationAsked, wantSent: false},
		{name: "web push sent when away", active: false, provider: models.ProviderTypeWebPush, event: EventTaskDone, wantSent: true},
		{name: "desktop question skipped while active", active: true, provider: models.ProviderTypeLocal, event: EventTaskSessionClarificationAsked, wantSent: false},
		{name: "desktop other banner kept while active", active: true, provider: models.ProviderTypeLocal, event: EventTaskSessionTurnFinished, wantSent: true},
		{name: "desktop question sent when away", active: false, provider: models.ProviderTypeLocal, event: EventTaskSessionClarificationAsked, wantSent: true},
		{name: "system banner kept while active", active: true, provider: models.ProviderTypeSystem, event: EventTaskSessionClarificationAsked, wantSent: true},
	}
	log, err := logger.NewFromZap(zap.NewNop())
	if err != nil {
		t.Fatalf("create logger: %v", err)
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			svc := NewService(nil, nil, nil, log, nil, false)
			capture := &captureProvider{}
			svc.RegisterProvider(tc.provider, capture)
			if tc.active {
				svc.Presence().Touch("u1")
			}
			provider := &models.Provider{ID: "p1", UserID: "u1", Type: tc.provider, Enabled: true}
			if err := svc.dispatchProvider(context.Background(), "u1", provider, notificationPayload{EventType: tc.event, Title: "t"}); err != nil {
				t.Fatalf("dispatchProvider: %v", err)
			}
			if sent := len(capture.messages) == 1; sent != tc.wantSent {
				t.Fatalf("sent = %v, want %v", sent, tc.wantSent)
			}
		})
	}
}
