from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, TYPE_CHECKING

from fastapi import Depends, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from fastapi.middleware.cors import CORSMiddleware
import numpy as np
import tensorflow as tf
import keras
from PIL import Image, ImageDraw
import io
import base64
import os
import json
import shutil
import tempfile
import h5py
import re
from pydantic import BaseModel
from jose import JWTError, jwt
from passlib.context import CryptContext
from chatbot.sql_assistant import build_chartjs_from_rows, generate_sql_plan, is_readonly_sql

try:
    from supabase import Client, create_client
except ImportError:
    Client = None
    create_client = None

if TYPE_CHECKING:
    from supabase import Client as SupabaseClient
else:
    SupabaseClient = Any

app = FastAPI()


def _load_local_env() -> None:
    """Load backend/.env into process environment if present."""
    env_path = os.path.join(os.path.dirname(__file__), ".env")
    if not os.path.exists(env_path):
        return

    try:
        with open(env_path, "r", encoding="utf-8") as f:
            for raw_line in f:
                line = raw_line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                key, value = line.split("=", 1)
                # Handle UTF-8 BOM on first key if file was saved with BOM.
                clean_key = key.strip().lstrip("\ufeff")
                clean_value = value.strip()
                if not os.getenv(clean_key):
                    os.environ[clean_key] = clean_value
    except Exception as exc:
        print(f"Warning: failed to load .env: {exc}")


_load_local_env()


class BinEmptyRequest(BaseModel):
    bin_id: str = "bin-001"


class ChatRequest(BaseModel):
    question: str
    bin_id: str = "bin-001"


class SqlChatRequest(BaseModel):
    question: str
    bin_id: str = "bin-001"


class SignupRequest(BaseModel):
    email: str
    password: str


class LoginRequest(BaseModel):
    email: str
    password: str

# Enable CORS for React
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

def _replace_legacy_batch_shape(node):
    if isinstance(node, dict):
        if "batch_shape" in node and "batch_input_shape" not in node:
            node["batch_input_shape"] = node.pop("batch_shape")
        for value in node.values():
            _replace_legacy_batch_shape(value)
    elif isinstance(node, list):
        for item in node:
            _replace_legacy_batch_shape(item)


def _remove_key_recursive(node, key_name):
    removed = False
    if isinstance(node, dict):
        if key_name in node:
            node.pop(key_name)
            removed = True
        for value in node.values():
            if _remove_key_recursive(value, key_name):
                removed = True
    elif isinstance(node, list):
        for item in node:
            if _remove_key_recursive(item, key_name):
                removed = True
    return removed


def _extract_bad_key(exc):
    if len(exc.args) >= 2 and isinstance(exc.args[1], str):
        return exc.args[1]

    message = str(exc)
    match = re.search(r"\['([^']+)'\]", message)
    if match:
        return match.group(1)

    match = re.search(r"understood:\s*'([^']+)'", message)
    if match:
        return match.group(1)

    return None


def _iso_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _parse_ts(value: Any) -> Optional[datetime]:
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    if not value:
        return None
    text = str(value).replace("Z", "+00:00")
    try:
        dt = datetime.fromisoformat(text)
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _normalize_legacy_dtype_policy(node):
    if isinstance(node, dict):
        for key in list(node.keys()):
            value = node[key]
            if isinstance(value, dict) and value.get("class_name") == "DTypePolicy":
                policy_name = value.get("config", {}).get("name", "float32")
                node[key] = policy_name
            else:
                _normalize_legacy_dtype_policy(value)
    elif isinstance(node, list):
        for index, item in enumerate(node):
            if isinstance(item, dict) and item.get("class_name") == "DTypePolicy":
                node[index] = item.get("config", {}).get("name", "float32")
            else:
                _normalize_legacy_dtype_policy(item)


def load_compatible_model(model_path):
    if hasattr(tf, "keras") and hasattr(tf.keras, "models"):
        loader = tf.keras.models.load_model
    else:
        loader = keras.models.load_model

    try:
        return loader(model_path, compile=False)
    except (ValueError, TypeError, AttributeError):
        pass

    tmp_file = None
    try:
        with tempfile.NamedTemporaryFile(suffix=".h5", delete=False) as temp:
            tmp_file = temp.name

        shutil.copy2(model_path, tmp_file)

        with h5py.File(tmp_file, "r") as h5f:
            model_config = h5f.attrs.get("model_config")
            if model_config is None:
                raise ValueError("model_config not found in .h5 file")

            if isinstance(model_config, bytes):
                model_config = model_config.decode("utf-8")

        config_json = json.loads(model_config)
        _replace_legacy_batch_shape(config_json)
        _normalize_legacy_dtype_policy(config_json)

        for _ in range(10):
            with h5py.File(tmp_file, "r+") as h5f:
                h5f.attrs["model_config"] = json.dumps(config_json)

            try:
                return loader(tmp_file, compile=False)
            except (ValueError, TypeError, AttributeError) as exc:
                bad_key = _extract_bad_key(exc)
                if bad_key == "batch_shape":
                    _replace_legacy_batch_shape(config_json)
                    continue

                if bad_key and _remove_key_recursive(config_json, bad_key):
                    _normalize_legacy_dtype_policy(config_json)
                    continue

                raise

        raise RuntimeError("Failed to sanitize model config for current TensorFlow/Keras runtime")
    finally:
        if tmp_file and os.path.exists(tmp_file):
            os.remove(tmp_file)


MODEL_PATH = os.path.join(os.path.dirname(__file__), "waste_classifier_mobilenetv2_3.h5")
model = load_compatible_model(MODEL_PATH)

classes = ['cardboard', 'metal', 'organic', 'paper', 'plastic']

SUPABASE_URL = os.getenv("SUPABASE_URL", "")
SUPABASE_KEY = (
    os.getenv("SUPABASE_SECRET_KEY", "")
    or os.getenv("SUPABASE_SERVICE_ROLE_KEY", "")
    or os.getenv("SUPABASE_ANON_KEY", "")
)
supabase: Optional[SupabaseClient] = None

if SUPABASE_URL and SUPABASE_KEY and create_client:
    try:
        supabase = create_client(SUPABASE_URL, SUPABASE_KEY)
        print("Supabase connected")
    except Exception as exc:
        print(f"Supabase init failed: {exc}")
else:
    print("Supabase not configured. Set SUPABASE_URL and SUPABASE_SECRET_KEY.")


JWT_SECRET_KEY = os.getenv("JWT_SECRET_KEY", "change-this-jwt-secret")
JWT_ALGORITHM = "HS256"
JWT_EXPIRE_MINUTES = int(os.getenv("JWT_EXPIRE_MINUTES", "1440"))
# Use sha256_crypt for new passwords to avoid bcrypt's 72-byte input limit.
# Keep bcrypt in the context so legacy hashes can still be verified.
pwd_context = CryptContext(schemes=["sha256_crypt", "bcrypt"], deprecated="auto")
auth_scheme = HTTPBearer(auto_error=False)


def _require_supabase() -> SupabaseClient:
    if not supabase:
        raise HTTPException(status_code=503, detail="Supabase is not configured on backend")
    return supabase


def _create_access_token(email: str) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": email,
        "iat": int(now.timestamp()),
        "exp": int((now.timestamp()) + JWT_EXPIRE_MINUTES * 60),
    }
    return jwt.encode(payload, JWT_SECRET_KEY, algorithm=JWT_ALGORITHM)


def _decode_access_token(token: str) -> str:
    try:
        payload = jwt.decode(token, JWT_SECRET_KEY, algorithms=[JWT_ALGORITHM])
        email = payload.get("sub")
        if not email:
            raise HTTPException(status_code=401, detail="Invalid token payload")
        return str(email)
    except JWTError:
        raise HTTPException(status_code=401, detail="Invalid or expired token")


def _get_current_user_email(credentials: Optional[HTTPAuthorizationCredentials] = Depends(auth_scheme)) -> str:
    if not credentials or not credentials.credentials:
        raise HTTPException(status_code=401, detail="Missing authentication token")
    return _decode_access_token(credentials.credentials)


def _fetch_waste_logs(bin_id: str) -> List[Dict[str, Any]]:
    client = _require_supabase()
    query = client.table("waste_logs").select("id,type,confidence,timestamp,bin_id").eq("bin_id", bin_id).order("timestamp", desc=False)
    response = query.execute()
    return response.data or []


def _fetch_bin_events(bin_id: str) -> List[Dict[str, Any]]:
    client = _require_supabase()
    query = client.table("bin_events").select("id,event_type,timestamp,bin_id").eq("bin_id", bin_id).order("timestamp", desc=False)
    response = query.execute()
    return response.data or []


@app.post("/auth/signup")
def signup(payload: SignupRequest):
    client = _require_supabase()
    email = payload.email.strip().lower()
    password = payload.password

    if "@" not in email:
        raise HTTPException(status_code=400, detail="Please enter a valid email")
    if len(password) < 6:
        raise HTTPException(status_code=400, detail="Password must be at least 6 characters")

    try:
        existing = client.table("app_users").select("id,email").eq("email", email).limit(1).execute().data or []
    except Exception:
        raise HTTPException(status_code=500, detail="Auth table missing. Run backend/supabase_schema.sql in Supabase first.")
    if existing:
        raise HTTPException(status_code=409, detail="User already exists")

    try:
        password_hash = pwd_context.hash(password)
    except ValueError as exc:
        # Handles rare legacy bcrypt backend edge cases with very long passwords.
        raise HTTPException(status_code=400, detail=f"Invalid password: {exc}")
    try:
        created = client.table("app_users").insert({"email": email, "password_hash": password_hash}).execute().data or []
    except Exception:
        raise HTTPException(status_code=500, detail="Could not create user in Supabase")
    if not created:
        raise HTTPException(status_code=500, detail="Could not create user")

    token = _create_access_token(email)
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": {"email": email},
    }


@app.post("/auth/login")
def login(payload: LoginRequest):
    client = _require_supabase()
    email = payload.email.strip().lower()
    password = payload.password

    try:
        found = client.table("app_users").select("id,email,password_hash").eq("email", email).limit(1).execute().data or []
    except Exception:
        raise HTTPException(status_code=500, detail="Auth table missing. Run backend/supabase_schema.sql in Supabase first.")
    if not found:
        raise HTTPException(status_code=401, detail="Invalid email or password")

    user = found[0]
    try:
        is_valid = pwd_context.verify(password, user.get("password_hash", ""))
    except ValueError:
        raise HTTPException(status_code=401, detail="Invalid email or password")
    if not is_valid:
        raise HTTPException(status_code=401, detail="Invalid email or password")

    token = _create_access_token(email)
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": {"email": email},
    }


@app.get("/auth/me")
def me(current_user_email: str = Depends(_get_current_user_email)):
    return {"email": current_user_email}


def _compute_analytics(logs: List[Dict[str, Any]], events: List[Dict[str, Any]]) -> Dict[str, Any]:
    distribution: Dict[str, int] = {}
    organic = 0
    inorganic = 0

    day_counts: Dict[str, int] = {}
    day_type_counts: Dict[str, Dict[str, int]] = {}

    event_times: List[datetime] = []
    for event in events:
        ts = _parse_ts(event.get("timestamp"))
        if ts and event.get("event_type") == "emptied":
            event_times.append(ts)
    event_times.sort()

    fill_level_over_time: List[Dict[str, Any]] = []
    event_idx = 0
    running_fill = 0

    today = datetime.now(timezone.utc).date()
    total_today = 0

    for row in logs:
        waste_type = row.get("type") or "unknown"
        distribution[waste_type] = distribution.get(waste_type, 0) + 1
        if waste_type == "organic":
            organic += 1
        else:
            inorganic += 1

        ts = _parse_ts(row.get("timestamp"))
        if not ts:
            continue

        if ts.date() == today:
            total_today += 1

        day_key = ts.strftime("%Y-%m-%d")
        day_counts[day_key] = day_counts.get(day_key, 0) + 1

        if day_key not in day_type_counts:
            day_type_counts[day_key] = {}
        day_type_counts[day_key][waste_type] = day_type_counts[day_key].get(waste_type, 0) + 1

        while event_idx < len(event_times) and event_times[event_idx] <= ts:
            running_fill = 0
            event_idx += 1

        running_fill += 1
        fill_level_over_time.append({
            "timestamp": ts.strftime("%Y-%m-%d %H:%M"),
            "fill_level": running_fill
        })

    last_emptied = event_times[-1] if event_times else None
    if last_emptied:
        current_bin_fill = sum(1 for row in logs if (_parse_ts(row.get("timestamp")) or datetime.min.replace(tzinfo=timezone.utc)) > last_emptied)
    else:
        current_bin_fill = len(logs)

    waste_over_time = [{"date": day, "total": day_counts[day]} for day in sorted(day_counts.keys())]

    type_names = sorted({row.get("type") or "unknown" for row in logs})
    waste_type_trend: List[Dict[str, Any]] = []
    for day in sorted(day_type_counts.keys()):
        point: Dict[str, Any] = {"date": day}
        for waste_type in type_names:
            point[waste_type] = day_type_counts[day].get(waste_type, 0)
        waste_type_trend.append(point)

    waste_per_cycle: List[Dict[str, Any]] = []
    time_to_fill_bin: List[Dict[str, Any]] = []

    if event_times:
        cycle_start = None
        for idx, cycle_end in enumerate(event_times):
            if cycle_start is None:
                count = sum(1 for row in logs if (_parse_ts(row.get("timestamp")) and _parse_ts(row.get("timestamp")) <= cycle_end))
            else:
                count = sum(1 for row in logs if (_parse_ts(row.get("timestamp")) and cycle_start < _parse_ts(row.get("timestamp")) <= cycle_end))
                hours = (cycle_end - cycle_start).total_seconds() / 3600.0
                time_to_fill_bin.append({"cycle": f"Cycle {idx + 1}", "hours": round(hours, 2)})

            waste_per_cycle.append({"cycle": f"Cycle {idx + 1}", "count": count})
            cycle_start = cycle_end

    weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
    heatmap_matrix = [[0 for _ in range(24)] for _ in range(7)]
    for row in logs:
        ts = _parse_ts(row.get("timestamp"))
        if not ts:
            continue
        heatmap_matrix[ts.weekday()][ts.hour] += 1

    max_heat = max(max(day) for day in heatmap_matrix) if logs else 1
    heatmap_data: List[Dict[str, Any]] = []
    for day_index, day_name in enumerate(weekdays):
        for hour in range(24):
            heatmap_data.append({
                "day": day_name,
                "hour": hour,
                "value": heatmap_matrix[day_index][hour],
                "intensity": round(heatmap_matrix[day_index][hour] / max_heat, 3) if max_heat else 0
            })

    total_logs = len(logs)
    organic_pct = round((organic / total_logs) * 100, 2) if total_logs else 0
    inorganic_pct = round((inorganic / total_logs) * 100, 2) if total_logs else 0

    return {
        "kpis": {
            "total_items_today": total_today,
            "organic_percent": organic_pct,
            "inorganic_percent": inorganic_pct,
            "last_emptied_time": last_emptied.isoformat() if last_emptied else None,
            "current_bin_fill": current_bin_fill
        },
        "waste_distribution": [{"name": waste_type, "value": count} for waste_type, count in sorted(distribution.items())],
        "organic_vs_inorganic": [
            {"name": "organic", "value": organic},
            {"name": "inorganic", "value": inorganic}
        ],
        "waste_over_time": waste_over_time,
        "waste_type_trend": waste_type_trend,
        "fill_level_over_time": fill_level_over_time,
        "waste_per_cycle": waste_per_cycle,
        "time_to_fill_bin": time_to_fill_bin,
        "frequency_heatmap": heatmap_data,
        "available_types": type_names
    }

@app.post("/predict")
async def predict(
    file: UploadFile = File(...),
    bin_id: str = Form("bin-001"),
    current_user_email: str = Depends(_get_current_user_email),
):
    contents = await file.read()
    original_img = Image.open(io.BytesIO(contents)).convert("RGB")
    img = original_img.resize((224, 224))
    
    img_array = np.array(img) / 255.0
    img_array = np.expand_dims(img_array, axis=0)

    pred = model.predict(img_array)
    class_id = int(np.argmax(pred))
    confidence = float(np.max(pred))

    label = f"{classes[class_id]} ({confidence * 100:.2f}%)"
    annotated = original_img.copy()
    draw = ImageDraw.Draw(annotated)
    text_x, text_y = 12, 12
    text_bbox = draw.textbbox((text_x, text_y), label)
    draw.rectangle([
        text_bbox[0] - 8,
        text_bbox[1] - 6,
        text_bbox[2] + 8,
        text_bbox[3] + 6
    ], fill=(0, 30, 0))
    draw.text((text_x, text_y), label, fill=(110, 255, 176))

    buffer = io.BytesIO()
    annotated.save(buffer, format="JPEG")
    encoded_annotated = base64.b64encode(buffer.getvalue()).decode("utf-8")

    # Log each throw event into Supabase if configured.
    if supabase:
        try:
            supabase.table("waste_logs").insert({
                "type": classes[class_id],
                "confidence": confidence,
                "timestamp": _iso_now(),
                "bin_id": bin_id
            }).execute()
        except Exception as exc:
            print(f"Failed to write waste_logs: {exc}")

    return {
        "class": classes[class_id],
        "confidence": confidence,
        "image_base64": encoded_annotated
    }


@app.post("/bin/empty")
def empty_bin(payload: BinEmptyRequest, current_user_email: str = Depends(_get_current_user_email)):
    client = _require_supabase()
    try:
        client.table("bin_events").insert({
            "event_type": "emptied",
            "timestamp": _iso_now(),
            "bin_id": payload.bin_id
        }).execute()

        # Optional table upsert for quick UI reads.
        try:
            client.table("bin_status").upsert({
                "bin_id": payload.bin_id,
                "current_count": 0,
                "last_updated": _iso_now()
            }).execute()
        except Exception as exc:
            print(f"bin_status upsert skipped: {exc}")

        return {"status": "ok", "message": "Bin empty event logged"}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to log bin empty event: {exc}")


@app.get("/analytics")
def get_analytics(bin_id: str = "bin-001", current_user_email: str = Depends(_get_current_user_email)):
    logs = _fetch_waste_logs(bin_id)
    events = _fetch_bin_events(bin_id)
    analytics = _compute_analytics(logs, events)
    return {
        "bin_id": bin_id,
        "analytics": analytics
    }


@app.post("/chatbot/query")
def chatbot_query(payload: ChatRequest, current_user_email: str = Depends(_get_current_user_email)):
    question = payload.question.strip()
    if not question:
        raise HTTPException(status_code=400, detail="Question cannot be empty")

    logs = _fetch_waste_logs(payload.bin_id)
    events = _fetch_bin_events(payload.bin_id)
    analytics = _compute_analytics(logs, events)
    q = question.lower()

    docs: List[Dict[str, Any]] = []
    for row in logs[-120:]:
        docs.append({
            "source": "waste_logs",
            "text": f"{row.get('timestamp')} | {row.get('type')} | confidence {float(row.get('confidence') or 0):.2f}"
        })
    for row in events[-40:]:
        docs.append({
            "source": "bin_events",
            "text": f"{row.get('timestamp')} | {row.get('event_type')}"
        })

    keywords = [token for token in re.findall(r"[a-zA-Z0-9]+", q) if len(token) > 2]

    def score_doc(text: str) -> int:
        lower = text.lower()
        return sum(1 for token in keywords if token in lower)

    ranked = sorted(docs, key=lambda d: score_doc(d["text"]), reverse=True)
    top_docs = [doc for doc in ranked if score_doc(doc["text"]) > 0][:6]
    if not top_docs:
        top_docs = docs[-6:]

    kpis = analytics["kpis"]
    distribution = analytics["waste_distribution"]
    top_type = max(distribution, key=lambda x: x["value"])["name"] if distribution else "N/A"

    if "organic" in q and "inorganic" in q:
        ovs = analytics["organic_vs_inorganic"]
        answer = (
            f"Organic items: {ovs[0]['value']}, inorganic items: {ovs[1]['value']}. "
            f"Organic share is {kpis['organic_percent']}% for bin {payload.bin_id}."
        )
    elif "today" in q:
        answer = (
            f"Today total for bin {payload.bin_id}: {kpis['total_items_today']} items. "
            f"Current fill count is {kpis['current_bin_fill']}."
        )
    elif "empty" in q or "emptied" in q:
        answer = (
            f"Last empty event: {kpis['last_emptied_time'] or 'not available'}. "
            f"There are {len(events)} logged empty events."
        )
    elif "plastic" in q or "paper" in q or "organic" in q or "metal" in q or "cardboard" in q:
        type_counts = {d['name']: d['value'] for d in distribution}
        parts = [f"{name}: {count}" for name, count in sorted(type_counts.items())]
        answer = "Waste type counts: " + ", ".join(parts)
    else:
        answer = (
            f"Top detected waste type is {top_type}. "
            f"Total items today: {kpis['total_items_today']}, current fill: {kpis['current_bin_fill']}. "
            "Ask about trends, organic vs inorganic, empty events, or a specific waste type."
        )

    return {
        "answer": answer,
        "citations": top_docs,
        "bin_id": payload.bin_id
    }


def _summarize_sql_rows(rows: List[Dict[str, Any]], chart_hint: Optional[Dict[str, Any]] = None) -> str:
    if not rows:
        return "I could not find rows for this question in the selected time window."

    hint = chart_hint or {}
    x_key = hint.get("x") if isinstance(hint.get("x"), str) else None
    y_hint = hint.get("y")

    # Trend summary for two-series line charts (e.g., organic vs inorganic)
    if isinstance(y_hint, list) and len(y_hint) >= 2:
        y1, y2 = y_hint[0], y_hint[1]
        if y1 in rows[0] and y2 in rows[0]:
            first = rows[0]
            last = rows[-1]
            v1_first = float(first.get(y1, 0) or 0)
            v1_last = float(last.get(y1, 0) or 0)
            v2_first = float(first.get(y2, 0) or 0)
            v2_last = float(last.get(y2, 0) or 0)
            total_1 = sum(float(r.get(y1, 0) or 0) for r in rows)
            total_2 = sum(float(r.get(y2, 0) or 0) for r in rows)
            lead = y1.replace("_", " ") if total_1 >= total_2 else y2.replace("_", " ")

            return (
                f"Across {len(rows)} points, total {y1.replace('_', ' ')} is {int(total_1)} and "
                f"total {y2.replace('_', ' ')} is {int(total_2)}. "
                f"{y1.replace('_', ' ').title()} moved from {int(v1_first)} to {int(v1_last)}, and "
                f"{y2.replace('_', ' ').title()} moved from {int(v2_first)} to {int(v2_last)}. "
                f"Overall, {lead} is higher in this period."
            )

    # Category summary for bar/pie outputs.
    if isinstance(y_hint, str) and y_hint in rows[0]:
        sorted_rows = sorted(rows, key=lambda r: float(r.get(y_hint, 0) or 0), reverse=True)
        top = sorted_rows[0]
        category_key = x_key if x_key and x_key in top else next((k for k in top.keys() if k != y_hint), None)
        if category_key:
            top_name = str(top.get(category_key))
            top_value = float(top.get(y_hint, 0) or 0)
            total = sum(float(r.get(y_hint, 0) or 0) for r in rows)
            share = (top_value / total * 100.0) if total else 0.0
            return (
                f"The top category is {top_name} with {int(top_value)} items, "
                f"which is {share:.1f}% of the returned total ({int(total)} items)."
            )

    return f"I found {len(rows)} rows and visualized the most relevant numeric patterns for your question."


@app.post("/chatbot/sql")
def chatbot_sql_query(payload: SqlChatRequest, current_user_email: str = Depends(_get_current_user_email)):
    question = payload.question.strip()
    if not question:
        raise HTTPException(status_code=400, detail="Question cannot be empty")

    client = _require_supabase()
    model_name = os.getenv("OLLAMA_MODEL", "qwen2.5:1.5b")
    schema_hint = (
        "public.waste_logs(id uuid, type text, confidence float, timestamp timestamptz, bin_id text)\n"
        "public.bin_events(id uuid, event_type text, timestamp timestamptz, bin_id text)\n"
        "public.v_bin_fill(bin_id text, current_fill int, last_item_timestamp timestamptz)"
    )

    plan = generate_sql_plan(
        question=question,
        schema_hint=schema_hint,
        bin_id=payload.bin_id,
        model=model_name,
    )
    sql = (plan.get("sql") or "").strip()
    if not is_readonly_sql(sql):
        raise HTTPException(status_code=400, detail="Generated query was not read-only")

    try:
        result = client.rpc("execute_readonly_sql", {"query_text": sql}).execute()
        rows = result.data or []
        if isinstance(rows, str):
            rows = json.loads(rows)
        if not isinstance(rows, list):
            rows = []
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to execute read-only SQL: {exc}")

    chart_hint = plan.get("chart") if isinstance(plan.get("chart"), dict) else None
    chart = build_chartjs_from_rows(rows, chart_hint)
    insight = str(plan.get("insight") or "")
    summary = _summarize_sql_rows(rows, chart_hint)
    answer = f"{insight} {summary}"

    return {
        "answer": answer,
        "sql": sql,
        "rows": rows,
        "chart": chart,
        "model": model_name,
        "bin_id": payload.bin_id,
    }


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8010)