package mcp

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/kandev/kandev/internal/system/storage/workspaces"
	"github.com/kandev/kandev/internal/thinkingboard"
	ws "github.com/kandev/kandev/pkg/websocket"
	"github.com/mark3labs/mcp-go/mcp"
	"github.com/mark3labs/mcp-go/server"
)

const (
	boardArgBoard   = "board"
	boardArgKind    = "kind"
	boardArgFile    = "file"
	boardArgTask    = "task"
	boardArgFrom    = "from_line"
	boardArgTo      = "to_line"
	boardArgSteps   = "steps"
	boardArgReplace = "replace"
	boardMaxLines   = 120
	boardLineLength = 400
	boardTimeout    = 20 * time.Second
	boardTaskIDHelp = "Defaults to your current task when omitted. Only tasks within your reach."
)

var boardSecretFile = regexp.MustCompile(`(?i)^\.env|\.(pem|key|p12)$|^id_|credentials|secret`)

// registerThinkingBoardTools registers the tools that draw on the board a
// person opened over a task. Kandev sends the board's rules with the message.
func (s *Server) registerThinkingBoardTools() {
	str := func(help string) map[string]any { return map[string]any{"type": "string", "description": help} }
	num := func(help string) map[string]any { return map[string]any{"type": "integer", "description": help} }
	list := func(item map[string]any) map[string]any { return map[string]any{"type": "array", "items": item} }
	object := func(required []string, fields map[string]any) map[string]any {
		return map[string]any{"type": "object", "properties": fields, "required": required}
	}
	flag := map[string]any{"type": "boolean"}
	card := object([]string{"id"}, map[string]any{
		"id": str("Short id, stable between drawings."), "title": str("What it is, in plain words."),
		"type": map[string]any{"type": "string", "enum": thinkingboard.CardTypes, "description": "The picture on the card."},
		"who":  str("Who acts."), "show": str("A real example of what is inside, with real values."),
		"mood": map[string]any{"type": "string", "enum": []string{"good", "bad"}}, "text": str("One short line."),
		"tag": str("One or two words."), "rows": list(str("One short row. In a list, \"[x] \" is done and \"[ ] \" is not.")), "group": str("The box it sits in."),
		"opens":      str("Id of the board inside this card."),
		boardArgTask: str("task: a Kandev task id, or \"current\". Kandev keeps its title, step, state and pull requests up to date on the card."),
		"url":        str("pr, link: the web address. A click opens it."),
		"head":       list(str("table: a column name.")),
		"cells":      list(list(str("table: one cell; one list per row."))),
		"code":       str("code, diff: the lines. In a diff they start with + or -."),
		boardArgFile: str("picture: an image or an .html page that is already saved, best as its full path."),
	})
	line := object([]string{"from", "to"}, map[string]any{
		"id": str("Defaults to from>to."), "from": str("Card id."), "to": str("Card id."),
		"label": str("What moves along it."), "dashed": flag,
	})
	s.mcpServer.AddTool(
		mcp.NewTool("draw_board_kandev",
			mcp.WithDescription("Draw on the thinking board the person opened over the task. Merges by id: send only what is new or changed. Boards nest: a card's \"opens\" names the board inside it. kind=code shows real lines of a file. Cards can also be live Kandev tasks and pull requests, links, tables, lists, code, diffs and pictures, so nothing has to wait for the chat. Works only on a task within your reach and only while the person has the board open; otherwise answer in chat. read_board_kandev returns the rules for clear pictures."),
			mcp.WithString(mcpKeyTaskID, mcp.Description(boardTaskIDHelp)),
			mcp.WithString(boardArgBoard, mcp.Description("Board id. \"root\" is the first one.")),
			mcp.WithString("title", mcp.Description("What the picture is of, in plain words.")),
			mcp.WithString(boardArgKind, mcp.Enum("map", "sequence", "code")),
			mcp.WithArray("nodes", mcp.Items(card)),
			mcp.WithArray("edges", mcp.Items(line)),
			mcp.WithArray("remove", mcp.Items(str("Card or line id.")), mcp.Description("Ids to take away.")),
			mcp.WithBoolean(boardArgReplace, mcp.Description("Start this one board again; every other board stays. \"Clean the board\" means the board in front of them: the one your last walk ended on.")),
			mcp.WithBoolean("clear_all", mcp.Description("Delete every board, for good. Only when the person says to clear the entire board or everything.")),
			mcp.WithString(boardArgFile, mcp.Description("code: path relative to the workspace.")),
			mcp.WithNumber(boardArgFrom, mcp.Description("code: first line.")),
			mcp.WithNumber(boardArgTo, mcp.Description("code: last line, at most 120 lines.")),
		),
		s.wrapHandler("draw_board_kandev", s.boardHandler(ws.ActionMCPDrawBoard, s.drawingPayload)),
	)
	step := object([]string{boardArgBoard, "say"}, map[string]any{
		boardArgBoard: str("Board id."), "nodes": list(str("Card id.")), "edges": list(str("Line id.")),
		boardArgFrom: num("code: first line to light up."), boardArgTo: num("code: last line to light up."),
		"say": str("The sentence you say here."),
	})
	s.mcpServer.AddTool(
		mcp.NewTool("walk_board_kandev",
			mcp.WithDescription("Take the person through the open thinking board, 1 to 12 steps. A board they see for the first time is introduced: the first step names no nodes and says what the picture is, then each box gets its own step, then the lines between them. The camera moves to each step's cards and lines while its sentence is said. Draw first, then walk, then reply with the same sentences. Works only on a task within your reach and only while the person has the board open."),
			mcp.WithString(mcpKeyTaskID, mcp.Description(boardTaskIDHelp)),
			mcp.WithArray(boardArgSteps, mcp.Required(), mcp.Items(step)),
		),
		s.wrapHandler("walk_board_kandev", s.boardHandler(ws.ActionMCPWalkBoard, func(req mcp.CallToolRequest) (string, any, error) {
			return boardArgSteps, req.GetArguments()[boardArgSteps], nil
		})),
	)
	s.mcpServer.AddTool(
		mcp.NewTool("read_board_kandev",
			mcp.WithDescription("Read the thinking board of a task within your reach: what is on it now and the rules for drawing and talking on it."),
			mcp.WithReadOnlyHintAnnotation(true),
			mcp.WithDestructiveHintAnnotation(false),
			mcp.WithString(mcpKeyTaskID, mcp.Description(boardTaskIDHelp)),
		),
		s.wrapHandler("read_board_kandev", s.boardHandler(ws.ActionMCPReadBoard, nil)),
	)
}

// boardHandler sends one board request to Kandev and hands its text back. body
// names the payload field the tool fills.
func (s *Server) boardHandler(
	action string, body func(mcp.CallToolRequest) (field string, value any, err error),
) server.ToolHandlerFunc {
	return func(ctx context.Context, req mcp.CallToolRequest) (*mcp.CallToolResult, error) {
		taskID, err := s.resolveTaskID(req)
		if err != nil {
			return mcp.NewToolResultError("task_id is required"), nil
		}
		payload := map[string]any{mcpKeyTaskID: taskID, "session_id": s.sessionID}
		if body != nil {
			field, value, err := body(req)
			if err != nil {
				return mcp.NewToolResultError(err.Error()), nil
			}
			payload[field] = value
		}
		var reply struct {
			Text string `json:"text"`
		}
		// A person is watching and often listening, so a lost line must not hold
		// the agent's turn.
		ctx, cancel := context.WithTimeout(ctx, boardTimeout)
		defer cancel()
		err = s.backend.RequestPayload(ctx, action, payload, &reply)
		if errors.Is(err, context.DeadlineExceeded) {
			return mcp.NewToolResultError("The board did not answer. Say so in one sentence, go on without it, and try it again on the next message."), nil
		}
		if err != nil {
			return mcp.NewToolResultError(err.Error()), nil
		}
		return mcp.NewToolResultText(reply.Text), nil
	}
}

func (s *Server) drawingPayload(req mcp.CallToolRequest) (string, any, error) {
	drawing := map[string]any{}
	for _, key := range []string{boardArgBoard, "title", boardArgKind, "nodes", "edges", "remove", boardArgReplace, "clear_all"} {
		if value, ok := req.GetArguments()[key]; ok && value != nil {
			drawing[key] = value
		}
	}
	if err := findPictures(s.workspaceDir, drawing["nodes"]); err != nil {
		return "", nil, err
	}
	if file := req.GetString(boardArgFile, ""); file != "" {
		from := req.GetInt(boardArgFrom, 1)
		code, err := readBoardCode(s.workspaceDir, file, from, req.GetInt(boardArgTo, from+boardMaxLines-1))
		if err != nil {
			return "", nil, err
		}
		drawing["code"] = code
	}
	return "drawing", drawing, nil
}

// findPictures gives every picture card the full path of its file, which the
// page reads as it is. An agent saves pictures next to the repository as often
// as in it, and a path that leads nowhere would be a blank card.
func findPictures(workspace string, nodes any) error {
	items, _ := nodes.([]any)
	if workspace == "" {
		return nil
	}
	for _, item := range items {
		node, _ := item.(map[string]any)
		file, _ := node[boardArgFile].(string)
		if file == "" {
			continue
		}
		path, ok := findPicture(workspace, file)
		if !ok {
			return fmt.Errorf("nothing was drawn: there is no picture %q. Save it first, or give its full path", file)
		}
		node[boardArgFile] = path
	}
	return nil
}

func findPicture(workspace, file string) (string, bool) {
	places := []string{filepath.Join(workspace, file)}
	if filepath.IsAbs(file) {
		places = []string{filepath.Clean(file)}
	} else if taskDir := filepath.Dir(workspace); isFile(filepath.Join(taskDir, workspaces.OwnershipMarkerFilename)) {
		places = append(places, filepath.Join(taskDir, file))
	}
	for _, path := range places {
		if isFile(path) {
			return path, true
		}
	}
	return "", false
}

func isFile(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.Mode().IsRegular()
}

// readBoardCode reads lines of a file inside the workspace. A link that leaves
// the workspace, or a file that holds secrets, is refused.
func readBoardCode(workspace, file string, from, to int) (*thinkingboard.Code, error) {
	if workspace == "" {
		return nil, errors.New("this agent has no workspace to read files from")
	}
	root, err := filepath.EvalSymlinks(workspace)
	if err != nil {
		return nil, errors.New("the workspace is not available")
	}
	path := file
	if !filepath.IsAbs(path) {
		path = filepath.Join(root, path)
	}
	path, err = filepath.EvalSymlinks(path)
	if err != nil {
		return nil, fmt.Errorf("no file %q in the workspace", file)
	}
	inside, err := filepath.Rel(root, path)
	if err != nil || !filepath.IsLocal(inside) {
		return nil, fmt.Errorf("%q is outside the workspace", file)
	}
	if boardSecretFile.MatchString(filepath.Base(path)) || boardSecretFile.MatchString(filepath.Base(file)) {
		return nil, errors.New("that file may hold secrets, so it cannot go on the board")
	}
	if from < 1 || to < from || to-from >= boardMaxLines {
		return nil, fmt.Errorf("from_line and to_line must be a range of 1 to %d lines", boardMaxLines)
	}
	lines, err := readLines(path, from, to)
	if err != nil {
		return nil, fmt.Errorf("%q cannot be read as text", file)
	}
	if len(lines) == 0 {
		return nil, fmt.Errorf("%q has no line %d", file, from)
	}
	return &thinkingboard.Code{File: filepath.ToSlash(inside), From: from, Lines: lines}, nil
}

func readLines(path string, from, to int) ([]string, error) {
	info, err := os.Stat(path)
	if err != nil || !info.Mode().IsRegular() {
		return nil, errors.New("not a file")
	}
	file, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer func() { _ = file.Close() }()
	scanner := bufio.NewScanner(file)
	scanner.Buffer(nil, 1<<20)
	var lines []string
	for number := 1; number <= to && scanner.Scan(); number++ {
		if number < from {
			continue
		}
		if !utf8.Valid(scanner.Bytes()) {
			return nil, errors.New("not text")
		}
		line := []rune(strings.TrimRight(scanner.Text(), "\r"))
		lines = append(lines, string(line[:min(len(line), boardLineLength)]))
	}
	return lines, scanner.Err()
}
