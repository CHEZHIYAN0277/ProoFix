"""Controlled local Git proof publication; no GitHub request is made."""

import hashlib
import json
import sys
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from git import Repo

from backend.config import Settings
from backend.services.github_pr import GitHubPRService
from backend.services.proof_bundle import (
    build_verification_bundle, generate_verification_workflow, proof_artifact_hash,
    proof_bundle_relative_path, workflow_relative_path,
)
from backend.state.schema import RunStateModel

BASE = "def valid():\n    return False\n"
PATCH = "def valid():\n    return True\n"


def _setup(tmp_path):
    remote = Repo.init(tmp_path / "remote.git", bare=True)
    work = tmp_path / "work"
    repo = Repo.init(work)
    repo.git.config("user.email", "proofix@example.invalid")
    repo.git.config("user.name", "Proofix Test")
    (work / "app.py").write_text(BASE)
    repo.index.add(["app.py"])
    repo.index.commit("base")
    base = repo.head.commit.hexsha
    repo.create_remote("origin", str(remote.working_tree_dir or tmp_path / "remote.git"))
    (work / "app.py").write_text(PATCH)
    state = RunStateModel(run_id="publication", repo_path=str(work), base_commit_sha=base,
                          reproduction={"status": "CONFIRMED", "reexecution_command": "python -m pytest tests/test_app.py"},
                          reproduction_confidence="exact_test",
                          mutation_result={"pytest_passed": True})
    bundle = build_verification_bundle(state)
    settings = Settings(github_dry_run=False, github_token="dummy",
                        github_repo_owner="example", github_repo_name="sample")
    return repo, remote, GitHubPRService(settings), bundle


def _publish(repo, service, bundle):
    return service.publish_fix_with_proof(
        repo_path=repo.working_tree_dir, branch="proofix-test",
        patch_files={"app.py": PATCH}, bundle=bundle, commit_message="fix: valid",
        title="fix: valid", draft=True, why_section="wrong result",
        what_section="return True", expected_source_hashes={
            "app.py": {"patched": hashlib.sha256(PATCH.encode()).hexdigest()}
        },
    )


def test_proof_commit_preserves_tested_code_and_body_matches_manifest(tmp_path, monkeypatch):
    repo, remote, service, bundle = _setup(tmp_path)
    bodies = []
    monkeypatch.setattr(service, "create_pr", lambda **kwargs: bodies.append(kwargs["body"]) or
                        "https://github.com/example/sample/pull/1")
    result, final = _publish(repo, service, bundle)
    assert result.status == "published", result.reason
    assert result.tested_patch_sha == repo.head.commit.parents[0].hexsha
    assert result.published_head_sha == repo.head.commit.hexsha
    assert result.tested_patch_sha != result.published_head_sha
    assert remote.commit("refs/heads/proofix-test").hexsha == result.published_head_sha
    assert repo.git.merge_base("--is-ancestor", result.tested_patch_sha,
                               result.published_head_sha) == ""
    assert result.pr_url and result.pr_url.endswith("/1")
    assert result.proof_artifact_hash == proof_artifact_hash(final)
    assert result.tested_patch_sha in bodies[0]
    assert result.published_head_sha in bodies[0]
    assert result.proof_artifact_hash in bodies[0]
    artifact = repo.git.show(f"{result.published_head_sha}:{proof_bundle_relative_path(final)}")
    assert json.loads(artifact)["bundle_hash"] == final.bundle_hash
    assert json.loads(artifact)["steps"][1]["patch_commit"] == result.tested_patch_sha
    assert bundle.steps[1].patch_commit == ""  # caller's preliminary snapshot was not mutated


def test_workflow_runs_on_source_test_and_proof_changes_and_checks_current_head(tmp_path):
    _, _, _, bundle = _setup(tmp_path)
    final = bundle.model_copy(deep=True)
    for step in final.steps:
        step.patch_commit = "a" * 40
    yaml = generate_verification_workflow(final)
    assert "types: [opened, synchronize, reopened]" in yaml
    assert "paths:" not in yaml  # any PR update, including source-only or test-only
    assert "github.event.pull_request.head.sha" in yaml
    assert "Source or test changed after tested commit" in yaml
    assert proof_bundle_relative_path(final) in yaml
    assert workflow_relative_path(final) in yaml


@pytest.mark.parametrize("changed_path", ["app.py", "tests/test_app.py"])
def test_later_source_or_test_commit_is_stale_against_tested_sha(tmp_path, monkeypatch, changed_path):
    repo, _, service, bundle = _setup(tmp_path)
    monkeypatch.setattr(service, "create_pr", lambda **kwargs: "https://example.invalid/pull/1")
    result, _ = _publish(repo, service, bundle)
    assert result.status == "published"
    path = tmp_path / "work" / changed_path
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("# changed after validation\n")
    repo.index.add([changed_path])
    repo.index.commit("post-proof change")
    changed = set(repo.git.diff("--name-only", result.tested_patch_sha, repo.head.commit.hexsha).splitlines())
    assert changed_path in changed
    assert changed_path not in {proof_bundle_relative_path(bundle), workflow_relative_path(bundle)}


def test_later_proof_only_change_breaks_artifact_hash(tmp_path, monkeypatch):
    repo, _, service, bundle = _setup(tmp_path)
    monkeypatch.setattr(service, "create_pr", lambda **kwargs: "https://example.invalid/pull/1")
    result, final = _publish(repo, service, bundle)
    assert result.status == "published"
    path = tmp_path / "work" / proof_bundle_relative_path(final)
    path.write_text(path.read_text() + "\n")
    assert hashlib.sha256(path.read_bytes()).hexdigest() != result.proof_artifact_hash


def test_push_failure_is_failed_not_published(tmp_path):
    repo, _, service, bundle = _setup(tmp_path)
    repo.delete_remote(repo.remote("origin"))
    result, final = _publish(repo, service, bundle)
    assert result.status == "failed"
    assert result.pr_url is None
    assert result.published_head_sha is None
    assert result.tested_patch_sha == final.steps[1].patch_commit
    assert result.reason.startswith("GitHub push failed (")


def test_unavailable_base_commit_is_rejected_before_push(tmp_path):
    repo, _, service, bundle = _setup(tmp_path)
    for step in bundle.steps:
        step.base_commit = "f" * 40
    result, _ = _publish(repo, service, bundle)
    assert result.status == "failed"
    assert result.pr_url is None
    assert result.published_head_sha is None


def test_pr_creation_failure_retains_unpublished_evidence(tmp_path, monkeypatch):
    repo, _, service, bundle = _setup(tmp_path)

    def fail(**kwargs):
        raise RuntimeError("token=secret")

    monkeypatch.setattr(service, "create_pr", fail)
    result, final = _publish(repo, service, bundle)
    assert result.status == "failed"
    assert result.pr_url is None
    assert result.published_head_sha
    assert result.proof_artifact_hash == proof_artifact_hash(final)
    assert "secret" not in result.reason


def test_stale_remote_head_or_pr_body_is_rejected(tmp_path, monkeypatch):
    repo, _, service, bundle = _setup(tmp_path)
    monkeypatch.setattr(service, "_verify_remote_branch", lambda *args: (_ for _ in ()).throw(ValueError("stale")))
    result, _ = _publish(repo, service, bundle)
    assert result.status == "failed"
    assert result.published_head_sha is None

    repo2, _, service2, bundle2 = _setup(tmp_path / "second")
    monkeypatch.setattr(service2, "format_pr_body_with_proof", lambda *args, **kwargs: "stale")
    result2, _ = _publish(repo2, service2, bundle2)
    assert result2.status == "failed"
    assert result2.pr_url is None


def test_disabled_and_dry_run_are_distinct(tmp_path):
    repo, _, _, bundle = _setup(tmp_path)
    disabled = GitHubPRService(Settings(github_dry_run=False, github_token=""))
    dry = GitHubPRService(Settings(github_dry_run=True, github_token=""))
    disabled_result, _ = _publish(repo, disabled, bundle)
    dry_result, _ = _publish(repo, dry, bundle)
    assert disabled_result.status == "disabled"
    assert dry_result.status == "dry_run"
    assert disabled_result.pr_url is None and dry_result.pr_url is None


def test_existing_pr_body_is_updated_on_republication(tmp_path, monkeypatch):
    _, _, service, _ = _setup(tmp_path)
    existing = MagicMock(html_url="https://github.com/example/sample/pull/1")
    github_repo = MagicMock()
    github_repo.get_pulls.return_value = [existing]
    client = MagicMock()
    client.get_repo.return_value = github_repo
    monkeypatch.setitem(sys.modules, "github", SimpleNamespace(Github=lambda token: client))

    url = service.create_pr(title="fix", body="new proof identity", branch="proofix-test")
    assert url == existing.html_url
    existing.edit.assert_called_once_with(body="new proof identity")
    github_repo.create_pull.assert_not_called()
