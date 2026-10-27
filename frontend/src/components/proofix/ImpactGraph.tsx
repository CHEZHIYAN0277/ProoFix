import { useId, useMemo, useState } from "react";
import { ArrowRight, FileCode2, Folder, GitBranch, Search } from "lucide-react";
import type { BlastImpact, BlastScopeFile } from "./blastTypes";
import "./agentGraphs.css";

const directory = (path: string) =>
  path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "Repository root";

/** File-level traversal only: arrow direction represents A5 exploration, not a call graph. */
export function ImpactGraph({
  impact,
  onSelect,
  selectedPath,
}: {
  impact: BlastImpact;
  onSelect: (file: BlastScopeFile) => void;
  selectedPath?: string | null;
}) {
  const marker = useId().replace(/:/g, "");
  const [depth, setDepth] = useState("all");
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [limit, setLimit] = useState(12);
  const [trace, setTrace] = useState(false);
  const origin = impact.origin?.resolvedPath ?? impact.origin?.normalizedPath ?? impact.origins[0];
  const focused = impact.scope.find((f) => f.path === selectedPath);
  const traced = useMemo(() => {
    const paths = new Set<string>();
    let cursor = focused;
    while (cursor && !paths.has(cursor.path)) {
      paths.add(cursor.path);
      cursor = impact.scope.find((f) => f.path === cursor?.reachedVia);
    }
    return paths;
  }, [focused, impact.scope]);
  const visible = impact.scope.filter(
    (f) =>
      f.path === origin ||
      ((depth === "all" || (f.hopCount !== null && f.hopCount <= Number(depth))) &&
        (!query || f.path.toLowerCase().includes(query.toLowerCase())) &&
        (!trace || traced.has(f.path))),
  );
  const dense = visible.length > 10;
  const groups = new Map<string, BlastScopeFile[]>();
  for (const file of visible) {
    const key =
      file.path === origin
        ? file.path
        : dense
          ? `${file.hopCount ?? "?"}:${visible.length > 200 ? "all modules" : directory(file.path)}`
          : file.path;
    groups.set(key, [...(groups.get(key) ?? []), file]);
  }
  const lanes = new Map<number, number>();
  const nodes = [...groups.entries()].map(([id, files]) => {
    const hop = files[0].hopCount ?? impact.maxHop + 1;
    const row = lanes.get(hop) ?? 0;
    lanes.set(hop, row + 1);
    return { id, files, x: 24 + hop * 300, y: 52 + row * 132 };
  });
  const fileNode = new Map(nodes.flatMap((n) => n.files.map((f) => [f.path, n] as const)));
  const edgeGroups = new Map<string, (typeof impact.edges)[number]>();
  for (const edge of impact.edges) {
    const from = fileNode.get(edge.from);
    const to = fileNode.get(edge.to);
    if (from && to && from !== to) edgeGroups.set(`${from.id}:${to.id}:${edge.basis}`, edge);
  }
  const edges = [...edgeGroups.values()];
  const width = Math.max(300, ...nodes.map((n) => n.x + 284));
  const height = Math.max(250, ...nodes.map((n) => n.y + 130));
  const selectedGroup = nodes.find((n) => n.id === expanded);
  return (
    <div className="agent-graph" role="group" aria-label="Change-centered impact graph">
      <div className="ag-heading">
        <div>
          <span className="ag-eyebrow">A5 / CHANGE IMPACT</span>
          <h4>Follow the change.</h4>
          <p>Explore what could be affected through recorded import relationships.</p>
        </div>
        <GitBranch size={24} aria-hidden="true" />
      </div>
      <div className="ag-toolbar">
        <label className="ag-search">
          <Search size={14} aria-hidden="true" />
          <input
            aria-label="Find affected file"
            placeholder="Find a file…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <label>
          Depth{" "}
          <select
            aria-label="Dependency depth"
            value={depth}
            onChange={(e) => setDepth(e.target.value)}
          >
            <option value="all">All recorded</option>
            {Array.from({ length: impact.maxHop }, (_, i) => (
              <option key={i} value={i + 1}>
                {i + 1} hop{i ? "s" : ""}
              </option>
            ))}
          </select>
        </label>
        <button disabled={!focused} aria-pressed={trace} onClick={() => setTrace(!trace)}>
          Trace selected path
        </button>
        <span>
          {visible.length} / {impact.scope.length} files
        </span>
      </div>
      <p className="ag-caveat">
        File-level analysis · import matches may be approximate · repository-wide completeness is
        not measured. Arrows show traversal direction.
      </p>
      <div className="ag-viewport" tabIndex={0} aria-label="Scrollable impact graph">
        <div className="ag-canvas" style={{ width, height }}>
          <svg width={width} height={height} aria-hidden="true">
            <defs>
              <marker id={marker} markerWidth="7" markerHeight="7" refX="6" refY="3" orient="auto">
                <path d="M0,0 L6,3 L0,6" fill="var(--color-status-running)" />
              </marker>
            </defs>
            <g data-testid="impact-traversal-edges">
              {edges.map((edge, i) => {
                const a = fileNode.get(edge.from)!;
                const b = fileNode.get(edge.to)!;
                if (a === b) return null;
                return (
                  <path
                    key={i}
                    d={`M${a.x + 252},${a.y + 50} C${a.x + 280},${a.y + 50} ${b.x - 28},${b.y + 50} ${b.x},${b.y + 50}`}
                    stroke={
                      edge.basis === "name_contains"
                        ? "var(--color-status-retry)"
                        : "var(--color-status-running)"
                    }
                    strokeDasharray={edge.basis === "name_contains" ? "4 4" : undefined}
                    fill="none"
                    markerEnd={`url(#${marker})`}
                  />
                );
              })}
            </g>
          </svg>
          {[...lanes.keys()].map((hop) => (
            <span className="ag-lane-label" key={hop} style={{ left: 24 + hop * 300 }}>
              {hop === 0
                ? "REPAIR ORIGIN"
                : hop > impact.maxHop
                  ? "DEPTH UNKNOWN"
                  : `${hop} HOP${hop === 1 ? "" : "S"}`}
            </span>
          ))}
          {nodes.map((node) => (
            <button
              key={node.id}
              className={`ag-node ${node.files.some((f) => f.path === origin) ? "ag-origin" : ""} ${node.files.some((f) => f.path === selectedPath) ? "ag-selected" : ""}`}
              style={{ left: node.x, top: node.y }}
              onClick={() => {
                if (node.files.length === 1) onSelect(node.files[0]);
                setExpanded(node.id);
                setLimit(12);
              }}
              aria-label={`Inspect ${node.files.length > 1 ? (visible.length > 200 ? `Depth ${node.files[0].hopCount ?? "unknown"}` : directory(node.files[0].path)) : node.files[0].path}`}
            >
              <span className="ag-node-top">
                {node.files.length > 1 ? <Folder size={15} /> : <FileCode2 size={15} />}{" "}
                {node.files.length > 1
                  ? `${node.files.length} files · expand`
                  : node.files[0].role === "test-only"
                    ? "Related test"
                    : node.files[0].path === origin
                      ? "Repair origin"
                      : "Potential impact"}
              </span>
              <strong>
                {node.files.length > 1
                  ? visible.length > 200
                    ? `Depth ${node.files[0].hopCount ?? "unknown"}`
                    : directory(node.files[0].path)
                  : node.files[0].path}
              </strong>
              <span className="ag-node-foot">
                {node.files.some((f) => f.humanReviewRequired)
                  ? "Human review required"
                  : "Inspect dependency evidence"}
                <ArrowRight size={13} />
              </span>
            </button>
          ))}
        </div>
      </div>
      {visible.length <= 1 && (
        <p className="ag-caveat">
          No other files match this view. Clear filters to inspect the recorded scope.
        </p>
      )}
      {selectedGroup && selectedGroup.files.length > 1 && (
        <div className="ag-inspector">
          <h5>
            {visible.length > 200 ? "Files at this depth" : directory(selectedGroup.files[0].path)}{" "}
            · {selectedGroup.files.length} files
          </h5>
          <div className="ag-file-list">
            {selectedGroup.files.slice(0, limit).map((f) => (
              <button
                key={f.path}
                onClick={() => onSelect(f)}
                aria-pressed={selectedPath === f.path}
              >
                {f.path}
                <ArrowRight size={13} />
              </button>
            ))}
          </div>
          {limit < selectedGroup.files.length && (
            <button onClick={() => setLimit(limit + 12)}>Show 12 more files</button>
          )}
        </div>
      )}
      {focused && (
        <div className="ag-inspector">
          <span className="ag-eyebrow">DEPENDENCY EVIDENCE</span>
          <h5>{focused.path}</h5>
          <p>
            {focused.reachedVia
              ? `Reached through ${focused.reachedVia}`
              : "Traversal origin; no incoming step recorded."}
          </p>
          {impact.edges
            .filter((e) => e.to === focused.path || e.from === focused.path)
            .map((e, i) => (
              <div className="ag-evidence" key={i}>
                <code>
                  {e.from} → {e.to}
                </code>
                <span>
                  {e.direction === "forward"
                    ? "Imports matched dependency"
                    : "Reached a possible importer"}{" "}
                  ·{" "}
                  {e.basis === "name_contains"
                    ? "Name match only — may be a false edge"
                    : "Path suffix match"}
                </span>
              </div>
            ))}
          <p>
            Patch eligibility:{" "}
            {focused.autoPatchable ? "in auto-patch scope" : "outside auto-patch scope"}. Planned
            modification: unavailable in this analysis.
          </p>
        </div>
      )}
    </div>
  );
}
