// Package thinkingboard keeps the picture a person and their agent think on:
// boards of cards and lines, one set per task. The agent draws and walks it
// through MCP tools; the task page shows it full screen.
package thinkingboard

import (
	"errors"
	"fmt"
	"maps"
	"regexp"
	"slices"
	"strings"
)

const (
	rootID       = "root"
	kindMap      = "map"
	kindSequence = "sequence"
	kindCode     = "code"
	kindTask     = "task"

	maxBoards    = 60
	maxItems     = 60
	maxWalkSteps = 12
	introCards   = 2
	easyCards    = 7
)

// CardTypes are the pictures a card can have. The page draws one for each.
var CardTypes = []string{
	"service", "file", "folder", "process", "api", "database", "cloud", "screen", "person", "state", "start",
	"question", "option", "picked", "dropped", "decision", "open", "idea", "risk",
	kindTask, "pr", "link", "table", "list", kindCode, "diff", "picture",
}

// needs is the field a card is empty without. These cards show the thing itself,
// so they need no example, and several of them are easy to take in.
var needs = map[string]string{
	kindTask: kindTask, "pr": "url", "link": "url", "table": "cells", "list": "rows", kindCode: kindCode, "diff": kindCode,
	"picture": "file",
}

// Item is a card or a line. The page owns the optional fields, so an item stays
// open: a field that is not sent keeps its old value.
type Item map[string]any

func (i Item) text(key string) string {
	value, _ := i[key].(string)
	return value
}

func (i Item) lineID() string {
	if id := i.text("id"); id != "" {
		return id
	}
	return i.text("from") + ">" + i.text("to")
}

func (i Item) cardID() string { return i.text("id") }

func (i Item) isWithout(field string) bool {
	switch value := i[field].(type) {
	case nil:
		return true
	case string:
		return strings.TrimSpace(value) == ""
	case []any:
		return len(value) == 0
	default:
		return false
	}
}

func (i Item) showsItself() bool { return needs[i.text("type")] != "" }

// Code is a piece of a real file on a code board.
type Code struct {
	File  string   `json:"file"`
	From  int      `json:"from"`
	Lines []string `json:"lines"`
}

// Board is one picture.
type Board struct {
	Title string `json:"title"`
	Kind  string `json:"kind"`
	Nodes []Item `json:"nodes"`
	Edges []Item `json:"edges"`
	Code  *Code  `json:"code,omitempty"`
	// Met is set once the person was walked through the board.
	Met bool `json:"met,omitempty"`
}

// Boards is every board of one task by id. "root" is the first one.
type Boards map[string]Board

func newBoards() Boards {
	return Boards{rootID: {Title: "Thinking board", Kind: kindMap, Nodes: []Item{}, Edges: []Item{}}}
}

// Drawing is one change to one board.
type Drawing struct {
	Board   string   `json:"board"`
	Title   string   `json:"title"`
	Kind    string   `json:"kind"`
	Nodes   []Item   `json:"nodes"`
	Edges   []Item   `json:"edges"`
	Remove  []string `json:"remove"`
	Replace bool     `json:"replace"`
	Code    *Code    `json:"code"`
}

// Step is one stop of a walk.
type Step struct {
	Board    string   `json:"board"`
	Nodes    []string `json:"nodes,omitempty"`
	Edges    []string `json:"edges,omitempty"`
	FromLine int      `json:"from_line,omitempty"`
	ToLine   int      `json:"to_line,omitempty"`
	Say      string   `json:"say"`
}

// draw returns the boards after a change. The input is never modified, so a
// refused drawing leaves no trace. wiped tells the page a new topic started.
func (b Boards) draw(d Drawing) (next Boards, wiped bool, err error) {
	id := d.Board
	if id == "" {
		id = rootID
	}
	board, err := b[id].changed(id, d)
	if err != nil {
		return nil, false, err
	}
	wiped = d.Replace && id == rootID
	next = Boards{}
	if !wiped {
		maps.Copy(next, b)
	}
	next[id] = board
	if d.Replace && !wiped {
		next.dropLeftovers(id, b.inside(id))
	}
	if len(next) > maxBoards {
		return nil, false, fmt.Errorf("there are already %d boards; start again with replace on \"root\"", maxBoards)
	}
	return next, wiped, nil
}

func (b Board) changed(id string, d Drawing) (Board, error) {
	if b.Kind == "" || d.Replace {
		b = Board{Title: id, Kind: kindMap}
	}
	if d.Title != "" {
		b.Title = d.Title
	}
	if d.Kind != "" {
		b.Kind = d.Kind
	}
	if d.Code != nil {
		b.Code = d.Code
	}
	b.Nodes = without(merged(b.Nodes, d.Nodes, Item.cardID), d.Remove, Item.cardID)
	b.Edges = without(merged(b.Edges, d.Edges, Item.lineID), d.Remove, Item.lineID)
	if len(d.Edges) == 0 { // a removed card takes its lines with it
		b.Edges = slices.DeleteFunc(b.Edges, func(line Item) bool {
			return !b.hasCard(line.text("from")) || !b.hasCard(line.text("to"))
		})
	}
	return b, b.check(id)
}

func (b Board) check(id string) error {
	if !slices.Contains([]string{kindMap, kindSequence, kindCode}, b.Kind) {
		return errors.New("kind is map, sequence or code")
	}
	if b.Kind == kindCode && b.Code == nil {
		return errors.New("a code board needs file, from_line and to_line")
	}
	if len(b.Nodes) > maxItems || len(b.Edges) > maxItems {
		return fmt.Errorf("a board holds at most %d cards and %d lines", maxItems, maxItems)
	}
	for _, card := range b.Nodes {
		// Kandev knows the title of its own task, also after it changes.
		if card.cardID() == "" || (card.text("title") == "" && card.text("type") != kindTask) {
			return errors.New("every node needs an id and a title")
		}
		if !slices.Contains(CardTypes, card.text("type")) {
			return fmt.Errorf("node %q needs a type, one of: %s", card.cardID(), strings.Join(CardTypes, ", "))
		}
		if field := needs[card.text("type")]; field != "" && card.isWithout(field) {
			return fmt.Errorf("node %q is a %s and needs %q", card.cardID(), card.text("type"), field)
		}
		if url := card.text("url"); url != "" && !webAddress.MatchString(url) {
			return fmt.Errorf("node %q: url starts with https://", card.cardID())
		}
	}
	for _, line := range b.Edges {
		for _, end := range []string{line.text("from"), line.text("to")} {
			if !b.hasCard(end) {
				return fmt.Errorf("edge %s points at %q, which is not a node on %q", line.lineID(), end, id)
			}
		}
	}
	return nil
}

func (b Board) hasCard(id string) bool {
	return slices.ContainsFunc(b.Nodes, func(card Item) bool { return card.cardID() == id })
}

func (b Board) hasLine(id string) bool {
	return slices.ContainsFunc(b.Edges, func(line Item) bool { return line.lineID() == id })
}

func merged(old, changes []Item, idOf func(Item) string) []Item {
	out := append([]Item{}, old...)
	for _, change := range changes {
		at := slices.IndexFunc(out, func(item Item) bool { return idOf(item) == idOf(change) })
		if at < 0 {
			out = append(out, change)
			continue
		}
		item := maps.Clone(out[at])
		maps.Copy(item, change)
		out[at] = item
	}
	return out
}

func without(items []Item, gone []string, idOf func(Item) string) []Item {
	return slices.DeleteFunc(items, func(item Item) bool { return slices.Contains(gone, idOf(item)) })
}

// checkWalk makes sure every stop of a walk is on the board.
func (b Boards) checkWalk(steps []Step) error {
	if len(steps) == 0 || len(steps) > maxWalkSteps {
		return fmt.Errorf("a walk has 1 to %d steps", maxWalkSteps)
	}
	for i, step := range steps {
		board, ok := b[step.Board]
		if !ok {
			return fmt.Errorf("step %d: no board %q", i+1, step.Board)
		}
		if strings.TrimSpace(step.Say) == "" {
			return fmt.Errorf("step %d: say is empty", i+1)
		}
		for _, id := range step.Nodes {
			if !board.hasCard(id) {
				return fmt.Errorf("step %d: no node %q on %q", i+1, id, step.Board)
			}
		}
		for _, id := range step.Edges {
			if !board.hasLine(id) {
				lines := make([]string, 0, len(board.Edges))
				for _, line := range board.Edges {
					lines = append(lines, line.lineID())
				}
				return fmt.Errorf("step %d: no line %q on %q. Lines: %s", i+1, id, step.Board, strings.Join(lines, ", "))
			}
		}
	}
	return nil
}

// checkIntroductions makes sure a board the person has never been shown is
// introduced before it is explained: first the whole picture, then every box.
func (b Boards) checkIntroductions(steps []Step) error {
	for _, id := range b.unmet(steps) {
		if err := b[id].checkIntroduction(id, steps); err != nil {
			return fmt.Errorf("they see board %q for the first time, so introduce it: %w", id, err)
		}
	}
	return nil
}

func (b Board) checkIntroduction(id string, steps []Step) error {
	named := map[string]bool{}
	first := true
	for i, step := range steps {
		if step.Board != id {
			continue
		}
		if first && len(step.Nodes)+len(step.Edges) > 0 {
			return fmt.Errorf("step %d must name no nodes or edges and say what this picture is and why we look at it", i+1)
		}
		first = false
		if len(step.Nodes) > introCards {
			return fmt.Errorf("step %d lights %d boxes; give each box its own step", i+1, len(step.Nodes))
		}
		for _, card := range step.Nodes {
			named[card] = true
		}
	}
	if b.boxes() > easyCards {
		return nil // too many to name one by one; the drawing already said so
	}
	var missing []string
	for _, card := range b.Nodes {
		if !card.showsItself() && !named[card.cardID()] {
			missing = append(missing, card.cardID())
		}
	}
	if len(missing) > 0 {
		return fmt.Errorf("say what these boxes are too, one step each: %s", strings.Join(missing, ", "))
	}
	return nil
}

// unmet lists the walked boards the person has not been taken through before.
// Lines of code need no introduction of boxes.
func (b Boards) unmet(steps []Step) []string {
	var out []string
	for _, step := range steps {
		board := b[step.Board]
		if !board.Met && board.Kind != kindCode && !slices.Contains(out, step.Board) {
			out = append(out, step.Board)
		}
	}
	return out
}

// depth is how many boxes the person went into to reach a board.
func (b Boards) depth(id string) int {
	for level := 0; level < len(b); level++ {
		if id == rootID {
			return level
		}
		up := slices.IndexFunc(b.ids(), func(other string) bool {
			return slices.ContainsFunc(b[other].Nodes, func(card Item) bool { return card.text("opens") == id })
		})
		if up < 0 {
			return level
		}
		id = b.ids()[up]
	}
	return 0
}

var webAddress = regexp.MustCompile(`^https?://`)

var codeName = regexp.MustCompile(`\.\w{1,5}$|[_/]|\(\)|[a-z][A-Z]`)

// notes tells the agent what it drew and what would make the picture clearer.
func (b Boards) notes(id string) string {
	board := b[id]
	out := []string{fmt.Sprintf("Drawn on %q: %d nodes, %d lines.", id, len(board.Nodes), len(board.Edges))}
	if !board.Met && board.Kind != kindCode {
		out = append(out, "They have not seen this board yet: introduce it before you explain anything on it.")
	}
	closed, lost := b.unreachable()
	if len(closed) > 0 {
		out = append(out, "Still closed: "+strings.Join(closed, ", ")+". Draw one only when the talk gets there, never all at once.")
	}
	if len(lost) > 0 {
		out = append(out, "Nobody can reach: "+strings.Join(lost, ", ")+`. Set "opens" on a node of the board above.`)
	}
	if board.boxes() > easyCards {
		out = append(out, "More than 7 boxes is hard to take in. Take some away, or move a part inside one box.")
	}
	if b.depth(id) > 1 && board.Kind != kindCode {
		out = append(out, "This is a picture inside a picture inside a picture, which is hard to follow. Unless they asked to go in, show it on the board above.")
	}
	if board.Kind == kindMap {
		out = append(out, board.cardNotes()...)
	}
	if twice := b.drawnTwice(id); len(twice) > 0 {
		out = append(out, "Drawn twice: "+strings.Join(twice, ", ")+". Keep one board for one story: move this into the board that has it.")
	}
	return strings.Join(out, " ")
}

func (b Board) boxes() int {
	count := 0
	for _, card := range b.Nodes {
		if !card.showsItself() {
			count++
		}
	}
	return count
}

func (b Board) cardNotes() []string {
	var out, names []string
	shown := false
	for _, card := range b.Nodes {
		if card.showsItself() {
			shown = true
			continue
		}
		if title := card.text("title"); codeName.MatchString(title) {
			names = append(names, fmt.Sprintf("%q", title))
		}
		shown = shown || card.text("show") != ""
	}
	if len(names) > 0 {
		out = append(out, "Code names on cards: "+strings.Join(names, ", ")+". Unless they asked for code, say what happens instead.")
	}
	if len(b.Nodes) > 2 && !shown {
		out = append(out, `No card has an example. Put real values in "show" so the picture explains itself.`)
	}
	return out
}

// inside lists every board that can be reached through the cards of a board.
func (b Boards) inside(id string) []string {
	var found []string
	queue := []string{id}
	for len(queue) > 0 {
		for _, card := range b[queue[0]].Nodes {
			next := card.text("opens")
			if _, drawn := b[next]; drawn && next != id && !slices.Contains(found, next) {
				found = append(found, next)
				queue = append(queue, next)
			}
		}
		queue = queue[1:]
	}
	return found
}

// dropLeftovers deletes the boards that were inside a board before it was
// started again, unless a card still leads to them.
func (b Boards) dropLeftovers(id string, before []string) {
	keep := map[string]bool{rootID: true}
	for _, from := range b.ids() {
		if from != id && slices.Contains(before, from) {
			continue
		}
		for _, board := range b.inside(from) {
			keep[board] = true
		}
	}
	for _, board := range before {
		if !keep[board] {
			delete(b, board)
		}
	}
}

// unreachable lists boards a card opens that are not drawn yet, and drawn
// boards no card opens.
func (b Boards) unreachable() (closed, lost []string) {
	opened := map[string]bool{rootID: true}
	for _, id := range b.ids() {
		for _, card := range b[id].Nodes {
			inside := card.text("opens")
			if inside == "" || opened[inside] {
				continue
			}
			opened[inside] = true
			if _, drawn := b[inside]; !drawn {
				closed = append(closed, inside)
			}
		}
	}
	for _, id := range b.ids() {
		if !opened[id] {
			lost = append(lost, id)
		}
	}
	return closed, lost
}

func (b Boards) drawnTwice(id string) []string {
	titles := map[string]bool{}
	for _, card := range b[id].Nodes {
		if !card.showsItself() {
			titles[strings.ToLower(card.text("title"))] = true
		}
	}
	var out []string
	for _, other := range b.ids() {
		if other == id {
			continue
		}
		for _, card := range b[other].Nodes {
			if titles[strings.ToLower(card.text("title"))] {
				out = append(out, fmt.Sprintf("%q is also on %q", card.text("title"), other))
			}
		}
	}
	return out
}

func (b Boards) ids() []string { return slices.Sorted(maps.Keys(b)) }
