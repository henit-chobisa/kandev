package service

import (
	"sync"
	"time"

	"github.com/kandev/kandev/internal/notifications/models"
)

// PresenceActiveWindow is how long one heartbeat from a focused, recently used
// Kandev window keeps its user "active".
const PresenceActiveWindow = 5 * time.Minute

// Presence keeps, in memory, when each user last sent an activity heartbeat.
// It is lost on restart, which only means notifications go out until the next
// heartbeat.
type Presence struct {
	mu         sync.Mutex
	lastActive map[string]time.Time
	now        func() time.Time
}

func NewPresence() *Presence {
	return &Presence{lastActive: map[string]time.Time{}, now: time.Now}
}

// Touch records a heartbeat for userID.
func (p *Presence) Touch(userID string) {
	if userID == "" {
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	p.lastActive[userID] = p.now()
}

// Active reports whether userID sent a heartbeat less than
// PresenceActiveWindow ago.
func (p *Presence) Active(userID string) bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	last, ok := p.lastActive[userID]
	return ok && p.now().Sub(last) < PresenceActiveWindow
}

// suppressedWhileActive reports whether a delivery is withheld because its
// user is at a Kandev window: the phone (Web Push) gets nothing, and the
// desktop banner for a question is replaced by the in-app question toast.
func suppressedWhileActive(active bool, providerType models.ProviderType, eventType string) bool {
	if !active {
		return false
	}
	switch providerType {
	case models.ProviderTypeWebPush:
		return true
	case models.ProviderTypeLocal:
		return eventType == EventTaskSessionClarificationAsked
	default:
		return false
	}
}
