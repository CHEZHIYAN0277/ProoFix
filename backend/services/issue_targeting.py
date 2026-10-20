"""One authority for whether a selected issue has a safe patch target."""

from backend.state.schema import RunStateModel


_DIRECT_SOURCES = frozenset({"issue_contract", "stack_trace", "import_mapping"})


def resolved_issue_target(state: RunStateModel) -> str | None:
    issue = state.issue_contract or {}
    reproduction = state.reproduction or {}
    blast = state.blast_graph or {}
    resolution = blast.get("target_resolution") or {}
    path = resolution.get("resolved_path")

    if not issue or reproduction.get("status") != "CONFIRMED":
        return None
    if path == (state.generated_test or {}).get("path"):
        return None
    if reproduction.get("failing_test") != issue.get("target_test"):
        return None
    if not path or resolution.get("source") not in _DIRECT_SOURCES:
        return None
    if path not in (blast.get("auto_patch_scope") or []):
        return None
    if issue.get("target_file") and path != issue["target_file"]:
        return None
    return str(path)
