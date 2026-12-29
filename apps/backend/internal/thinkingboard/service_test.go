package thinkingboard

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/kandev/kandev/internal/events/bus"
)

type pageSpy struct{ updates []Update }

func (p *pageSpy) Publish(_ context.Context, _ string, event *bus.Event) error {
	p.updates = append(p.updates, event.Data.(Update))
	return nil
}

func openBoard(t *testing.T) (*Service, *pageSpy) {
	t.Helper()
	page := &pageSpy{}
	service := NewService(t.TempDir(), page)
	require.True(t, service.SetOpen("task", true))
	return service, page
}

func card(id string, more ...Item) Item {
	item := Item{"id": id, "title": "Card " + id, "type": "idea", "show": "an example"}
	for _, extra := range more {
		for key, value := range extra {
			item[key] = value
		}
	}
	return item
}

func TestDraw(t *testing.T) {
	first := Drawing{Title: "How it works", Nodes: []Item{card("a"), card("b")}, Edges: []Item{{"from": "a", "to": "b", "label": "asks"}}}
	cases := []struct {
		name    string
		drawing Drawing
		says    string // part of the reply, or of the refusal
		refused bool
		check   func(t *testing.T, boards Boards)
	}{
		{name: "a second drawing keeps what it does not name", drawing: Drawing{Nodes: []Item{{"id": "a", "tag": "new"}}}, says: "2 nodes, 1 lines",
			check: func(t *testing.T, boards Boards) {
				require.Equal(t, "Card a", boards["root"].Nodes[0].text("title"))
				require.Equal(t, "new", boards["root"].Nodes[0].text("tag"))
			}},
		{name: "a removed card takes its lines with it", drawing: Drawing{Remove: []string{"b"}}, says: "1 nodes, 0 lines"},
		{name: "clearing everything leaves one board", drawing: Drawing{ClearAll: true, Nodes: []Item{card("z")}}, says: "1 nodes",
			check: func(t *testing.T, boards Boards) { require.Len(t, boards, 1) }},
		{name: "a card that opens a missing board is named", drawing: Drawing{Nodes: []Item{card("a", Item{"opens": "inside"})}}, says: "Still closed: inside"},
		{name: "a board nothing opens is named", drawing: Drawing{Board: "lost", Nodes: []Item{card("q")}}, says: "Nobody can reach: lost"},
		{name: "code names on cards are named", drawing: Drawing{Nodes: []Item{card("a", Item{"title": "server.go"})}}, says: "Code names on cards"},
		{name: "a line to nowhere", drawing: Drawing{Edges: []Item{{"from": "a", "to": "gone"}}}, says: `points at "gone"`, refused: true},
		{name: "a card without a known picture", drawing: Drawing{Nodes: []Item{{"id": "x", "title": "X", "type": "blob"}}}, says: "needs a type", refused: true},
		{name: "a live task needs no title", drawing: Drawing{Nodes: []Item{{"id": "t", "type": "task", "task": "current"}}}, says: "3 nodes"},
		{name: "a table without cells", drawing: Drawing{Nodes: []Item{{"id": "t", "type": "table", "title": "Compared"}}}, says: `needs "cells"`, refused: true},
		{name: "a link that is not a web page", drawing: Drawing{Nodes: []Item{{"id": "l", "type": "link", "title": "Click", "url": "javascript:alert(1)"}}}, says: "url starts with https://", refused: true},
		{name: "a code board without a file", drawing: Drawing{Board: "c", Kind: "code"}, says: "needs file", refused: true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			service, page := openBoard(t)
			_, err := service.Draw(t.Context(), "task", "session", first)
			require.NoError(t, err)
			before, err := service.Get("task")
			require.NoError(t, err)

			reply, err := service.Draw(t.Context(), "task", "session", tc.drawing)
			after, loadErr := service.Get("task")
			require.NoError(t, loadErr)
			if tc.refused {
				require.ErrorContains(t, err, tc.says)
				require.Equal(t, before, after)
				require.Len(t, page.updates, 1)
				return
			}
			require.NoError(t, err)
			require.Contains(t, reply, tc.says)
			require.Len(t, page.updates, 2)
			require.Equal(t, tc.drawing.ClearAll, page.updates[1].Wiped)
			if tc.check != nil {
				tc.check(t, after)
			}
		})
	}
}

func TestClearing(t *testing.T) {
	opens := func(id, board string) Item { return card(id, Item{"opens": board}) }
	cases := []struct {
		name    string
		drawing Drawing
		left    []string
		blank   string
		refused bool
	}{
		{name: "only the board in front goes blank", drawing: Drawing{Board: "part", Replace: true}, left: []string{"deep", "part", "root"}, blank: "part"},
		{name: "a board they are not looking at is safe", drawing: Drawing{Replace: true}, left: []string{"deep", "part", "root"}, refused: true},
		{name: "the entire board goes when they ask", drawing: Drawing{Board: "part", ClearAll: true}, left: []string{"root"}, blank: "root"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			service, _ := openBoard(t)
			for _, d := range []Drawing{
				{Nodes: []Item{opens("a", "part")}},
				{Board: "part", Nodes: []Item{opens("b", "deep")}},
				{Board: "deep", Nodes: []Item{card("c")}},
			} {
				_, err := service.Draw(t.Context(), "task", "session", d)
				require.NoError(t, err)
			}
			_, err := service.Walk(t.Context(), "task", "session", introduction("part", "b"))
			require.NoError(t, err)

			_, err = service.Draw(t.Context(), "task", "session", tc.drawing)
			require.Equal(t, tc.refused, err != nil)
			boards, err := service.Get("task")
			require.NoError(t, err)
			require.Equal(t, tc.left, boards.ids())
			for id, board := range boards {
				require.Equal(t, id == tc.blank, len(board.Nodes) == 0, id)
			}
		})
	}
}

func TestWalkNamesOnlyWhatIsDrawn(t *testing.T) {
	service, page := openBoard(t)
	_, err := service.Draw(t.Context(), "task", "session", Drawing{Nodes: []Item{card("a")}})
	require.NoError(t, err)
	for want, steps := range map[string][]Step{
		"1 to 12 steps":  nil,
		`no board "x"`:   {{Board: "x", Say: "Look."}},
		`no node "gone"`: {{Board: "root", Nodes: []string{"gone"}, Say: "Look."}},
		`no line "a>b"`:  {{Board: "root", Edges: []string{"a>b"}, Say: "Look."}},
		"say is empty":   {{Board: "root"}},
	} {
		_, err := service.Walk(t.Context(), "task", "session", steps)
		require.ErrorContains(t, err, want)
	}
	reply, err := service.Walk(t.Context(), "task", "session", introduction("root", "a"))
	require.NoError(t, err)
	require.Contains(t, reply, "captions")
	require.Len(t, page.updates[1].Steps, 2)
}

func introduction(board string, cards ...string) []Step {
	steps := []Step{{Board: board, Say: "This is the picture."}}
	for _, id := range cards {
		steps = append(steps, Step{Board: board, Nodes: []string{id}, Say: "This is " + id + "."})
	}
	return steps
}

func TestANewBoardIsIntroducedFirst(t *testing.T) {
	service, _ := openBoard(t)
	explain := []Step{{Board: "root", Nodes: []string{"a", "b", "c"}, Say: "So this is why it fails."}}
	draw := func(d Drawing) string {
		reply, err := service.Draw(t.Context(), "task", "session", d)
		require.NoError(t, err)
		return reply
	}
	walk := func(steps []Step) error {
		_, err := service.Walk(t.Context(), "task", "session", steps)
		return err
	}
	require.Contains(t, draw(Drawing{Nodes: []Item{card("a"), card("b"), card("c")}}), "not seen this board yet")
	for want, steps := range map[string][]Step{
		"must name no nodes": explain,
		"lights 3 boxes":     append(introduction("root"), explain...),
		"boxes are too":      introduction("root", "a", "b"),
	} {
		require.ErrorContains(t, walk(steps), want)
	}
	require.NoError(t, walk(introduction("root", "a", "b", "c")))
	require.NoError(t, walk(explain), "a board they know needs no introduction")

	require.NotContains(t, draw(Drawing{Nodes: []Item{card("a", Item{"opens": "in"})}}), "not seen this board yet")
	draw(Drawing{Board: "in", Nodes: []Item{card("x", Item{"opens": "deep"})}})
	require.ErrorContains(t, walk([]Step{{Board: "in", Nodes: []string{"x"}, Say: "Look."}}), "must name no nodes")
	require.Contains(t, draw(Drawing{Board: "deep", Nodes: []Item{card("y")}}), "picture inside a picture")
	draw(Drawing{Replace: true, Nodes: []Item{card("a"), card("b"), card("c")}})
	require.ErrorContains(t, walk(explain), "must name no nodes", "a new topic is new to them")
}

func TestOnlyAnOpenBoardIsDrawnOn(t *testing.T) {
	service, page := openBoard(t)
	now := time.Now()
	service.now = func() time.Time { return now }
	require.Contains(t, service.PromptNote("task", "session"), "How to go part by part")
	_, err := service.Read("task", "session")
	require.NoError(t, err)
	require.Equal(t, reminder, service.PromptNote("task", "session"))
	require.Contains(t, service.PromptNote("task", "other"), "How to go part by part")
	require.Contains(t, service.CallPrompt("task"), "How to go part by part")

	closings := map[string]func(){
		"the person closes it": func() { service.SetOpen("task", false) },
		"the page went away":   func() { now = now.Add(openFor + time.Second) },
	}
	for name, closeBoard := range closings {
		t.Run(name, func(t *testing.T) {
			service.SetOpen("task", true)
			closeBoard()
			require.Empty(t, service.PromptNote("task", "session"))
			require.Equal(t, callNote, service.CallPrompt("task"))
			_, err := service.Draw(t.Context(), "task", "session", Drawing{Nodes: []Item{card("a")}})
			require.ErrorIs(t, err, ErrNotOpen)
			_, err = service.Walk(t.Context(), "task", "session", []Step{{Board: "root", Say: "Look."}})
			require.ErrorIs(t, err, ErrNotOpen)
			require.Empty(t, page.updates)
		})
	}
}
