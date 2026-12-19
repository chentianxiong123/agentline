"""AgentLine 配置层:环境变量与路径,唯一来源。"""
import os
from pathlib import Path
HOME = Path.home() / "workspace/agentline"
QUEUE = Path(os.environ.get("AGENTLINE_QUEUE", HOME / "queue"))
TOKEN = os.environ.get("AGENTLINE_TOKEN", "")
MODEL = os.environ.get("AGENTLINE_MODEL", "agentline-1")
TIMEOUT = int(os.environ.get("AGENTLINE_TIMEOUT", "600"))
PORT = int(os.environ.get("AGENTLINE_PORT", "8317"))
PLATFORM_TOKENS = int(os.environ.get("AGENTLINE_PLATFORM_TOKENS", "90000"))
LOGF = HOME / "agentline.jsonl"
SEENF = HOME / "seen.json"
GROWTHF = HOME / "operator_growth.json"
IMGDIR = HOME / "images"
