import os
import sys
from pathlib import Path
import redivis

# Read API token strictly from environment (never hardcode secrets in source)
token = os.environ.get("REDIVIS_API_TOKEN", "").strip()
if not token:
    print("ERROR: REDIVIS_API_TOKEN environment variable is not set.", file=sys.stderr)
    print("Set it first, e.g.: $env:REDIVIS_API_TOKEN='your_token_here'", file=sys.stderr)
    sys.exit(1)

REPO_ROOT = Path(__file__).resolve().parent
TASK2_DIR = REPO_ROOT / "ml_training" / "data" / "task2_advancement"
DOWNLOAD_DIR = TASK2_DIR / "LERA_Raw_Images"

print("Connecting to Stanford AIMI Redivis...")
dataset = redivis.organization("stanford").dataset("0jyf-46kmqh2vf")

print("Downloading clinical metadata labels...")
tables = dataset.list_tables()
if not tables:
    raise RuntimeError("No tables found! Your Stanford access might still be pending approval.")

table = tables[0]
print(f"Target locked on table: {table.name}")
df = table.to_pandas_dataframe()

TASK2_DIR.mkdir(parents=True, exist_ok=True)
meta_csv = TASK2_DIR / "lera_actual_metadata.csv"
df.to_csv(meta_csv, index=False)
print(f"Metadata saved to {meta_csv} ({len(df)} rows).")

print("Downloading LERA raw images...")
DOWNLOAD_DIR.mkdir(parents=True, exist_ok=True)
file_index = dataset.file_index()
file_index.download(path=str(DOWNLOAD_DIR))

print("All LERA data successfully downloaded!")
