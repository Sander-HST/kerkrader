#!/usr/bin/env python3
"""One-off, explicit opt-in GitHub issue metadata migration; no workflow."""
import argparse
import json
from pathlib import Path
import subprocess
from urllib.parse import quote


def api(endpoint, method="GET", body=None, paginate=False):
    args = ["gh", "api", "-X", method, "-H", "Accept: application/vnd.github+json",
            "-H", "X-GitHub-Api-Version: 2026-03-10", endpoint]
    if paginate:
        args += ["--paginate"]
    if body is not None:
        args += ["--input", "-"]
    result = subprocess.run(args, input=json.dumps(body) if body is not None else None,
                            capture_output=True, text=True, encoding="utf-8", check=True)
    if paginate:
        # Older gh versions emit consecutive JSON arrays, not a single array.
        decoder = json.JSONDecoder()
        remaining = result.stdout.lstrip()
        items = []
        while remaining:
            page, end = decoder.raw_decode(remaining)
            if not isinstance(page, list):
                raise ValueError(f"Expected array from {endpoint}")
            items.extend(page)
            remaining = remaining[end:].lstrip()
        return items
    return json.loads(result.stdout) if result.stdout.strip() else None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true", help="Write only the reviewed metadata")
    args = parser.parse_args()
    manifest = json.loads(Path(__file__).with_name("agent-backlog-migration.json").read_text(encoding="utf-8"))
    repo = manifest["repository"]
    prefix = f"repos/{repo}"
    title_by_number = {int(n): t for n, t in manifest["issue_titles"].items()}
    dependencies = {int(n): ds for n, ds in manifest["blocked_by"].items()}
    required_numbers = set(dependencies) | {d for ds in dependencies.values() for d in ds}
    issue_ids = {}
    for number in sorted(required_numbers):
        issue = api(f"{prefix}/issues/{number}")
        if issue.get("pull_request") or issue["title"] != title_by_number[number]:
            raise RuntimeError(f"#{number}: issue title/type changed; review and update inventory before applying")
        issue_ids[number] = issue["id"]

    existing_labels = {item["name"]: item for item in api(f"{prefix}/labels?per_page=100", paginate=True)}
    label_changes = []
    for name, metadata in manifest["labels"].items():
        old = existing_labels.get(name)
        if old is None:
            label_changes.append(("POST", f"{prefix}/labels", {"name": name, **metadata}))
        elif any(old.get(k) != v for k, v in metadata.items()):
            label_changes.append(("PATCH", f"{prefix}/labels/{quote(name, safe='')}", metadata))

    additions = []
    for number, blockers in sorted(dependencies.items()):
        existing = api(f"{prefix}/issues/{number}/dependencies/blocked_by?per_page=100", paginate=True)
        existing_ids = {item["id"] for item in existing}
        for blocker in blockers:
            if issue_ids[blocker] not in existing_ids:
                additions.append((number, blocker))

    print(f"{repo}: {len(label_changes)} label definitions to create/update; {len(additions)} dependency links to add")
    for number, blocker in additions:
        print(f"  #{number} blocked by #{blocker}")
    if not args.apply:
        print("Dry run only; no changes made.")
        return

    for method, endpoint, payload in label_changes:
        api(endpoint, method=method, body=payload)
    for number, blocker in additions:
        endpoint = f"{prefix}/issues/{number}/dependencies/blocked_by"
        api(endpoint, method="POST", body={"issue_id": issue_ids[blocker]})
        actual = api(endpoint + "?per_page=100", paginate=True)
        if issue_ids[blocker] not in {item["id"] for item in actual}:
            raise RuntimeError(f"Dependency verification failed: #{number} blocked by #{blocker}")
    print("Dependency writes verified. No issue status, assignee, automation or security settings changed.")


if __name__ == "__main__":
    try:
        main()
    except (subprocess.CalledProcessError, RuntimeError, KeyError, ValueError, OSError) as exc:
        # Abort on the first failure. Re-run the dry run to see any remaining work.
        print(f"Stopped: {exc}")
        raise SystemExit(1)
