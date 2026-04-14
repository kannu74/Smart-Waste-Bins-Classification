import json
import re
from typing import Any, Dict, List, Optional

try:
    import ollama
except ImportError:
    ollama = None

FORBIDDEN_SQL = re.compile(
    r"\b(insert|update|delete|drop|alter|truncate|create|grant|revoke|merge|copy|call|execute|comment|vacuum|analyze)\b",
    re.IGNORECASE,
)


def is_readonly_sql(sql: str) -> bool:
    cleaned = (sql or "").strip()
    if not cleaned:
        return False
    if ";" in cleaned:
        return False
    if not cleaned.lower().startswith("select"):
        return False
    if FORBIDDEN_SQL.search(cleaned):
        return False
    return True


def default_sql_fallback(question: str, bin_id: str) -> Dict[str, Any]:
    q = (question or "").lower()

    if ("organic" in q and "inorganic" in q) and ("trend" in q or "week" in q or "daily" in q):
        return {
            "sql": (
                "select date_trunc('day', timestamp)::date as day, "
                "sum(case when type = 'organic' then 1 else 0 end) as organic_count, "
                "sum(case when type <> 'organic' then 1 else 0 end) as inorganic_count "
                f"from public.waste_logs where bin_id = '{bin_id}' and timestamp >= now() - interval '7 day' "
                "group by day order by day"
            ),
            "insight": "Here is the previous week's daily trend for organic and inorganic waste.",
            "chart": {
                "type": "line",
                "x": "day",
                "y": ["organic_count", "inorganic_count"],
                "title": "Organic vs Inorganic Trend (Previous 7 Days)",
                "xLabel": "Date",
                "yLabel": "Items",
            },
        }

    if "organic" in q and "inorganic" in q:
        return {
            "sql": (
                "select type, count(*) as count "
                f"from public.waste_logs where bin_id = '{bin_id}' "
                "group by type order by count desc"
            ),
            "insight": "Comparing organic with all other categories for this bin.",
            "chart": {
                "type": "pie",
                "x": "type",
                "y": "count",
                "title": "Waste Type Share",
                "xLabel": "Category",
                "yLabel": "Items",
            },
        }

    if "trend" in q or "over time" in q or "daily" in q:
        return {
            "sql": (
                "select date_trunc('day', timestamp) as day, count(*) as total "
                f"from public.waste_logs where bin_id = '{bin_id}' "
                "group by day order by day"
            ),
            "insight": "Daily waste trend for the selected bin.",
            "chart": {
                "type": "line",
                "x": "day",
                "y": "total",
                "title": "Daily Waste Trend",
                "xLabel": "Date",
                "yLabel": "Items",
            },
        }

    return {
        "sql": (
            "select type, count(*) as count "
            f"from public.waste_logs where bin_id = '{bin_id}' "
            "group by type order by count desc"
        ),
        "insight": "Distribution of detected waste classes.",
        "chart": {
            "type": "bar",
            "x": "type",
            "y": "count",
            "title": "Waste Distribution",
            "xLabel": "Waste Type",
            "yLabel": "Items",
        },
    }


def _extract_first_json_object(text: str) -> Optional[Dict[str, Any]]:
    if not text:
        return None

    start = text.find("{")
    end = text.rfind("}")
    if start == -1 or end == -1 or end <= start:
        return None

    candidate = text[start : end + 1]
    try:
        parsed = json.loads(candidate)
        if isinstance(parsed, dict):
            return parsed
    except json.JSONDecodeError:
        return None
    return None


def generate_sql_plan(question: str, schema_hint: str, bin_id: str, model: str) -> Dict[str, Any]:
    fallback = default_sql_fallback(question, bin_id)
    if not ollama:
        return fallback

    system_prompt = (
        "You are a SQL assistant for Postgres/Supabase. "
        "Return exactly one JSON object with keys: sql, insight, chart. "
        "Rules: sql must be one single SELECT statement only, no semicolon, no write operations, "
        "no CTE that writes, no function calls that mutate data. "
        "Always filter with provided bin_id when relevant. "
        "chart must contain type (bar|line|pie), x, y, title, xLabel, yLabel."
    )

    user_prompt = (
        f"Question: {question}\n"
        f"bin_id: {bin_id}\n"
        f"Schema:\n{schema_hint}\n"
        "Return only JSON."
    )

    try:
        response = ollama.chat(
            model=model,
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            options={"temperature": 0.1},
        )
        content = response.get("message", {}).get("content", "")
        parsed = _extract_first_json_object(content)
        if not parsed:
            return fallback

        sql = str(parsed.get("sql", "")).strip()
        if "{bin_id}" in sql:
            sql = sql.replace("{bin_id}", bin_id)

        if not is_readonly_sql(sql):
            return fallback

        return {
            "sql": sql,
            "insight": str(parsed.get("insight", fallback["insight"])),
            "chart": parsed.get("chart") if isinstance(parsed.get("chart"), dict) else fallback["chart"],
        }
    except Exception:
        return fallback


def _pick_colors(count: int) -> List[str]:
    palette = [
        "rgba(239, 68, 68, 0.8)",
        "rgba(59, 130, 246, 0.8)",
        "rgba(34, 197, 94, 0.8)",
        "rgba(245, 158, 11, 0.8)",
        "rgba(168, 85, 247, 0.8)",
        "rgba(6, 182, 212, 0.8)",
        "rgba(236, 72, 153, 0.8)",
    ]
    return [palette[i % len(palette)] for i in range(max(1, count))]


def build_chartjs_from_rows(rows: List[Dict[str, Any]], hint: Optional[Dict[str, Any]] = None) -> Optional[Dict[str, Any]]:
    if not rows:
        return None

    hint = hint or {}
    first_row = rows[0]
    keys = list(first_row.keys())
    if not keys:
        return None

    requested_type = str(hint.get("type", "bar")).lower()
    chart_type = requested_type if requested_type in {"bar", "line", "pie"} else "bar"

    numeric_keys = []
    for key in keys:
        value = first_row.get(key)
        if isinstance(value, (int, float)):
            numeric_keys.append(key)

    x_key = str(hint.get("x", "")) if hint.get("x") in keys else ""
    if not x_key:
        non_numeric = [k for k in keys if k not in numeric_keys]
        x_key = non_numeric[0] if non_numeric else keys[0]

    y_keys: List[str] = []
    hinted_y = hint.get("y")
    if isinstance(hinted_y, list):
        y_keys = [k for k in hinted_y if k in numeric_keys]
    elif isinstance(hinted_y, str) and hinted_y in numeric_keys:
        y_keys = [hinted_y]

    if not y_keys:
        y_keys = numeric_keys[:2] if len(numeric_keys) > 1 and chart_type != "pie" else numeric_keys[:1]

    if not y_keys:
        return None

    labels = [str(row.get(x_key, "")) for row in rows]
    colors = _pick_colors(len(y_keys) if chart_type != "pie" else len(labels))

    datasets = []
    if chart_type == "pie":
        y_key = y_keys[0]
        datasets.append(
            {
                "label": y_key,
                "data": [float(row.get(y_key, 0) or 0) for row in rows],
                "backgroundColor": colors,
                "borderColor": "rgba(0, 0, 0, 0.3)",
                "borderWidth": 1,
            }
        )
    else:
        for idx, y_key in enumerate(y_keys):
            datasets.append(
                {
                    "label": y_key,
                    "data": [float(row.get(y_key, 0) or 0) for row in rows],
                    "backgroundColor": colors[idx],
                    "borderColor": colors[idx],
                    "borderWidth": 2,
                    "fill": False,
                    "tension": 0.25,
                }
            )

    title = str(hint.get("title", "Query Result Chart"))
    x_label = str(hint.get("xLabel") or x_key.replace("_", " ").title())
    y_label = str(hint.get("yLabel") or "Value")

    return {
        "type": chart_type,
        "data": {"labels": labels, "datasets": datasets},
        "options": {
            "responsive": True,
            "maintainAspectRatio": False,
            "plugins": {
                "legend": {"display": True, "labels": {"color": "#9ae6b4"}},
                "title": {"display": True, "text": title, "color": "#bbf7d0"},
            },
            "scales": {
                "x": {
                    "ticks": {"color": "#86efac"},
                    "grid": {"color": "rgba(74, 222, 128, 0.15)"},
                    "title": {"display": chart_type != "pie", "text": x_label, "color": "#86efac"},
                },
                "y": {
                    "ticks": {"color": "#86efac"},
                    "grid": {"color": "rgba(74, 222, 128, 0.15)"},
                    "title": {"display": chart_type != "pie", "text": y_label, "color": "#86efac"},
                },
            },
        },
    }
