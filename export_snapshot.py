import json
import sqlite_store
from publish_guard import validate_snapshot_payload

SNAPSHOT_PATH = "web-app/data/public-snapshot.json"


def write_snapshot(conn, path=SNAPSHOT_PATH):
    payload = sqlite_store.export_snapshot(conn)
    errors = validate_snapshot_payload(payload)
    if errors:
        preview = "; ".join(errors[:12])
        extra = f" (+{len(errors) - 12} more)" if len(errors) > 12 else ""
        raise ValueError(f"publish gate blocked snapshot: {preview}{extra}")
    with open(path, "w", encoding="utf-8", newline="\n") as handle:
        json.dump(payload, handle, ensure_ascii=False, indent=2)
        handle.write("\n")


if __name__ == "__main__":
    write_snapshot(sqlite_store.connect())
