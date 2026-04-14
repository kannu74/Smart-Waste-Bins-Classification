from __future__ import annotations

from collections import Counter
from datetime import datetime, timedelta, timezone
import pathlib
import random

from supabase import create_client


def load_env(env_path: pathlib.Path) -> dict[str, str]:
    env: dict[str, str] = {}
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        env[key.strip().lstrip("\ufeff")] = value.strip()
    return env


def weighted_waste_type(hour: int) -> str:
    # Slight behavior pattern: organic spikes near meal hours.
    if hour in {8, 9, 13, 14, 20, 21}:
        weights = [0.18, 0.12, 0.34, 0.16, 0.20]  # cardboard, metal, organic, paper, plastic
    else:
        weights = [0.16, 0.13, 0.20, 0.19, 0.32]

    return random.choices(
        ["cardboard", "metal", "organic", "paper", "plastic"],
        weights=weights,
        k=1,
    )[0]


def main() -> None:
    random.seed(42)

    project_root = pathlib.Path(__file__).resolve().parents[1]
    env_path = project_root / "backend" / ".env"
    env = load_env(env_path)

    supabase_url = env.get("SUPABASE_URL", "")
    supabase_key = env.get("SUPABASE_SECRET_KEY", "")
    if not supabase_url or not supabase_key:
        raise RuntimeError("Missing SUPABASE_URL or SUPABASE_SECRET_KEY in backend/.env")

    client = create_client(supabase_url, supabase_key)

    now = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
    start = (now - timedelta(days=14)).replace(hour=0)

    waste_logs: list[dict] = []
    bin_events: list[dict] = []
    per_type = Counter()

    current = start
    while current < now:
        weekday = current.weekday()  # 0=Mon
        hour = current.hour

        # Activity profile by hour/day for better trends + heatmap structure.
        if 7 <= hour <= 10:
            base = 3
        elif 11 <= hour <= 15:
            base = 5
        elif 16 <= hour <= 19:
            base = 4
        elif 20 <= hour <= 22:
            base = 2
        else:
            base = 0

        if weekday >= 5:
            base = max(0, base - 1)  # weekends slightly lighter

        # Small random variation.
        count_this_hour = max(0, base + random.randint(-1, 2))

        for _ in range(count_this_hour):
            waste_type = weighted_waste_type(hour)
            per_type[waste_type] += 1

            ts = current + timedelta(minutes=random.randint(0, 59), seconds=random.randint(0, 59))
            confidence = round(random.uniform(0.72, 0.99), 4)

            waste_logs.append(
                {
                    "type": waste_type,
                    "confidence": confidence,
                    "timestamp": ts.isoformat(),
                    "bin_id": "bin-001",
                }
            )

        current += timedelta(hours=1)

    # Create empty events roughly every 2 days in the evening.
    event_time = start + timedelta(days=2)
    while event_time < now:
        ts = event_time.replace(hour=19, minute=30) + timedelta(minutes=random.randint(-20, 20))
        bin_events.append(
            {
                "event_type": "emptied",
                "timestamp": ts.isoformat(),
                "bin_id": "bin-001",
            }
        )
        event_time += timedelta(days=2)

    # Insert in manageable chunks.
    chunk_size = 400
    for i in range(0, len(waste_logs), chunk_size):
        client.table("waste_logs").insert(waste_logs[i : i + chunk_size]).execute()

    for i in range(0, len(bin_events), chunk_size):
        client.table("bin_events").insert(bin_events[i : i + chunk_size]).execute()

    # Compute current fill based on inserted data (approx view for UI table).
    last_empty = max((datetime.fromisoformat(e["timestamp"]) for e in bin_events), default=None)
    if last_empty:
        current_fill = sum(1 for row in waste_logs if datetime.fromisoformat(row["timestamp"]) > last_empty)
    else:
        current_fill = len(waste_logs)

    client.table("bin_status").upsert(
        {
            "bin_id": "bin-001",
            "current_count": current_fill,
            "last_updated": datetime.now(timezone.utc).isoformat(),
        }
    ).execute()

    print("Inserted waste_logs:", len(waste_logs))
    print("Inserted bin_events:", len(bin_events))
    print("Updated bin_status current_count:", current_fill)
    print("Type distribution:", dict(per_type))


if __name__ == "__main__":
    main()
