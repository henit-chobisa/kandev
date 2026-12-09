# Documents

A Kandev plugin: a "Documents" panel on the task page (the `+` menu, beside Plan). It lists the task's Plan and the
markdown files in the card folder `~/Documents/projects/factory/<task id>/`, and shows one at a time.

A document can start with a legend, and mark lines with a tag:

```
<!-- legend
yay: green | You answered
check: amber | Assumed: check me
read-by: Spec, Build
-->

{yay} Claude credential in the sandbox: Claude OAuth token
```

The panel hides the tag, colours the line (green, amber, red, blue, grey) and writes the legend label at the right end.
The legend row filters the lines. Files named `*-v<number>.md` are old versions and are skipped.

Build: `make test`, `make package-host`. Set `KANDEV_DOCUMENTS_ROOT` to read another folder than the factory folder.

## Writing figures in a document

A fenced block with one of three languages is drawn as a figure instead of shown as code:

| Fence | Drawn as | Input |
|---|---|---|
| `vega-lite` | Chart | a Vega-Lite JSON spec |
| `mermaid` | Diagram | Mermaid text |
| `excalidraw` | Canvas | `{"elements":[...]}` with Excalidraw skeleton elements |

- A `> ` line right before the fence is the figure's caption. A blank line between them makes it a plain quote.
- Legend: the first lines of a document may be `<!-- legend` ... `-->` with `tag: colour | Label` lines and a `read-by: A, B` line. A line starting with `{tag}` is marked with that colour.
- Statecharts: write `stateDiagram-v2`. The path from `[*]`, following the first transition out of each state, is the line. Mark failures with `class Name bad` and name them `Title. What to do next`; they branch down in red. A self transition is a loop on that station. Other Mermaid kinds are drawn by Mermaid.
- A figure that cannot be drawn shows "Could not draw this chart: <reason>"; the rest of the document still renders.
- The libraries are bundled in `ui/vendor` and load only when a document has a figure.

## Images, videos and opening a file

- **Media line.** In a card-folder document, a line that holds only `![alt](path)` shows the file inline: png, jpg
  and jpeg as an image, webm and mp4 as a video with controls. The path is relative to the card folder, for example
  `![video](testing/02-open-at-file.webm)`. An image inside a sentence, another file type, and media in the Plan or
  a task document stay text. Media loads when it scrolls into view.
- **Media webhook.** `GET webhooks/media?task=<task id>&file=<path>` returns one file of the card folder. The path
  can never leave the folder, also not through a symlink. Errors: 400 for a bad task id or path, 404 for a missing
  file, 413 for a file over 4,000,000 bytes, 415 for any other file type.
- **Open at a file.** An agent call
  `open_panel_kandev {kind: "plugin", plugin_id: "kandev-plugin-documents", panel: "documents", params: {file: "testing.md"}}`
  selects that file. If the file is not listed yet, the panel waits up to 10 s for it. With no request, the panel
  opens on the card-folder file written last.
