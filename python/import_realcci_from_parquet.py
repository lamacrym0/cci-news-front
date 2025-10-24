from __future__ import annotations

import argparse
from dataclasses import dataclass
from typing import Optional, Dict, Any

import re
from datetime import datetime, timezone

import pandas as pd
import pycountry
from tqdm import tqdm

from firebase_admin import credentials, firestore, initialize_app
from google.cloud.firestore_v1 import Client, WriteBatch, DocumentReference


# =========================
# Helpers: Dates & Trimestres
# =========================

_QUARTER_RE = re.compile(r"^\s*(\d{4})-?Q([1-4])\s*$", re.IGNORECASE)

def _parse_quarter_string(s: str) -> Optional[datetime]:
    """
    Tente de parser un format 'YYYY-Qn' en datetime (1er jour du trimestre, UTC).
    Retourne None si le format ne correspond pas.
    """
    m = _QUARTER_RE.match(s)
    if not m:
        return None
    year = int(m.group(1))
    q = int(m.group(2))
    month = {1: 1, 2: 4, 3: 7, 4: 10}[q]
    return datetime(year, month, 1, tzinfo=timezone.utc)


def to_timestamp(dt_value: Any) -> datetime:
    """
    Convertit une valeur arbitraire en datetime Python timezone-aware (UTC).
    Firestore accepte directement un datetime aware et le stocke en Timestamp.

    Gère:
      - datetime (naïf ou aware) -> UTC
      - pandas.Timestamp / numpy datetime64 -> UTC
      - str (ex: '2024-03', '2024-03-01', '202403', '2024-Q1', etc.)
      - int/float epoch en secondes ou millisecondes (heuristique)
    """
    # Déjà un datetime Python
    if isinstance(dt_value, datetime):
        if dt_value.tzinfo is None:
            return dt_value.replace(tzinfo=timezone.utc)
        return dt_value.astimezone(timezone.utc)

    # pandas / numpy -> laissez pandas faire le job
    # (pd.to_datetime gère Timestamp, datetime64, etc.)
    # Strings (y compris 'YYYY-Qn')
    if isinstance(dt_value, str):
        # Gestion optionnelle des trimestres
        qdt = _parse_quarter_string(dt_value)
        if qdt:
            return qdt

        dt_pd = pd.to_datetime(dt_value, utc=True, errors="coerce")
        if pd.isna(dt_pd):
            raise ValueError(f"Impossible de parser la dateTime '{dt_value}'")
        return dt_pd.to_pydatetime()

    # Nombres (epoch)
    if isinstance(dt_value, (int, float)):
        val = int(dt_value)
        if val >= 10**12:      # millisecondes
            ts_sec = val / 1000.0
        elif val >= 10**9:     # secondes
            ts_sec = float(val)
        else:
            # cas rare: trop petit -> on suppose secondes quand même
            ts_sec = float(val)
        return datetime.fromtimestamp(ts_sec, tz=timezone.utc)

    # Dernier recours: laissez pandas tenter
    dt_pd = pd.to_datetime(dt_value, utc=True, errors="coerce")
    if pd.isna(dt_pd):
        raise ValueError(f"Type dateTime non pris en charge: {type(dt_value)} (valeur: {dt_value!r})")
    return dt_pd.to_pydatetime()


# =========================
# Helpers: Pays
# =========================

def iso3_to_english_name(iso3: str) -> Optional[str]:
    """
    Convertit un code ISO3 en nom anglais.
    Utilise pycountry puis un dictionnaire de fallbacks pour les cas spéciaux.
    """
    if not iso3:
        return None
    iso3 = str(iso3).strip().upper()

    special = {
        "XKX": "Kosovo",
        "SSD": "South Sudan",
        "PSE": "Palestine",
        "MAC": "Macao",
        "CIV": "Côte d'Ivoire",
        "COD": "Congo, The Democratic Republic of the",
        "COG": "Congo",
        "LAO": "Lao People's Democratic Republic",
        "SWZ": "Eswatini",
        "TLS": "Timor-Leste",
        "VEN": "Venezuela, Bolivarian Republic of",
        "IRN": "Iran, Islamic Republic of",
        "PRK": "Korea, Democratic People's Republic of",
        "KOR": "Korea, Republic of",
        "RUS": "Russian Federation",
        "SYR": "Syrian Arab Republic",
        "TZA": "Tanzania, United Republic of",
        "MDA": "Moldova, Republic of",
        "VNM": "Viet Nam",
        "BOL": "Bolivia, Plurinational State of",
        "BRN": "Brunei Darussalam",
    }

    try:
        c = pycountry.countries.get(alpha_3=iso3)
        if c and getattr(c, "name", None):
            return c.name
    except Exception:
        pass

    return special.get(iso3)


@dataclass
class ColumnNames:
    iso3: str
    value: str
    datetime: str


# =========================
# Firestore I/O
# =========================

def ensure_country_doc(db: Client, iso3: str, name_en: str, batch: WriteBatch) -> DocumentReference:
    """
    Upsert du doc pays sous countries/{ISO3}. On stocke { name: <english> }.
    Retourne la référence du document.
    """
    doc_ref = db.collection("countries").document(iso3)
    print(f"country_ref:{doc_ref}")
    batch.set(doc_ref, {"name": name_en}, merge=True)
    return doc_ref


def write_realcci_doc(
    db: Client,
    batch: WriteBatch,
    country_ref: DocumentReference,
    value: float,
    ts_dt: datetime,
):
    """
    Ecrit un document dans realCCI avec un id déterministe pour idempotence:
    <ISO3>_<epochSeconds>
    """
    epoch_s = int(ts_dt.timestamp())
    iso3 = country_ref.id
    print(f"country_ref:{country_ref}")
    doc_id = f"{iso3}_{epoch_s}"
    doc_ref = db.collection("realCCI").document(doc_id)
    batch.set(
        doc_ref,
        {
            "countryId": country_ref.id,  
            "value": float(value) if pd.notna(value) else None,
            "dateTime": ts_dt,   # datetime aware (UTC) -> Firestore Timestamp
        },
        merge=True,
    )


# =========================
# Main
# =========================

def run(
    parquet_path: str,
    project_id: str,
    credentials_path: str,
    cols: ColumnNames,
    dry_run: bool = False,
    batch_size: int = 450,  # marge < 500
):
    # Init Firebase Admin
    cred = credentials.Certificate(credentials_path)
    initialize_app(cred, {"projectId": project_id})
    db: Client = firestore.client()

    # Lire parquet
    df = pd.read_parquet(parquet_path)

    # Vérifs colonnes
    for c in (cols.iso3, cols.value, cols.datetime):
        if c not in df.columns:
            raise KeyError(f"Colonne manquante dans le parquet: '{c}'. Colonnes trouvées: {list(df.columns)}")

    # Sélection & renommage standard
    df = df[[cols.iso3, cols.value, cols.datetime]].copy()
    df.rename(columns={cols.iso3: "iso3", cols.value: "value", cols.datetime: "dateTime"}, inplace=True)

    # Normalisation
    df["iso3"] = df["iso3"].astype(str).str.strip().str.upper()
    df = df.dropna(subset=["iso3", "value", "dateTime"])
    df = df[df["iso3"] != ""]

    # Mapping ISO3 -> nom anglais (et contrôle)
    unique_iso3 = sorted(df["iso3"].unique().tolist())
    iso3_to_name: Dict[str, Optional[str]] = {code: iso3_to_english_name(code) for code in unique_iso3}
    missing = [k for k, v in iso3_to_name.items() if not v]
    if missing:
        raise ValueError(
            "Impossible de mapper ces ISO3 vers un nom anglais: "
            f"{missing}. Ajoutez des fallbacks si nécessaire dans 'iso3_to_english_name()'."
        )

    # BATCH 1: upsert des pays
    if not dry_run:
        batch = db.batch()
        ops = 0
        for iso3 in unique_iso3:
            ensure_country_doc(db, iso3, iso3_to_name[iso3], batch)
            ops += 1
            if ops >= batch_size:
                batch.commit()
                batch = db.batch()
                ops = 0
        if ops:
            batch.commit()

    # BATCH 2: écritures realCCI
    total_written = 0
    batch = db.batch() if not dry_run else None
    ops = 0

    iterator = df.itertuples(index=False, name=None)  # (iso3, value, dateTime)
    for iso3, val, dt_val in tqdm(iterator, total=len(df), desc="Import realCCI"):
        ts_dt = to_timestamp(dt_val)

        if dry_run:
            total_written += 1
            continue

        country_ref = db.collection("countries").document(iso3)
        print(country_ref.id)
        write_realcci_doc(db, batch, country_ref, val, ts_dt)
        ops += 1
        total_written += 1

        if ops >= batch_size:
            batch.commit()
            batch = db.batch()
            ops = 0

    if not dry_run and ops:
        batch.commit()

    print(f"Terminé. Lignes traitées: {len(df)}. Écritures (réelles ou simulées): {total_written}.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Importer un Parquet CCI vers Firestore")
    parser.add_argument("--parquet", required=True, help="Chemin du fichier Parquet")
    parser.add_argument("--project-id", required=True, help="ID du projet GCP/Firebase (ex: cci-news-16390)")
    parser.add_argument("--credentials", required=True, help="Chemin vers la clé service account JSON")
    parser.add_argument("--iso3-col", default="iso3", help="Nom de colonne ISO3 dans le parquet (ex: REF_AREA)")
    parser.add_argument("--value-col", default="value", help="Nom de colonne valeur (ex: OBS_VALUE)")
    parser.add_argument("--datetime-col", default="dateTime", help="Nom de colonne date/temps (ex: TIME_PERIOD)")
    parser.add_argument("--dry-run", action="store_true", help="Simulation sans écrire dans Firestore")
    args = parser.parse_args()

    cols = ColumnNames(iso3=args.iso3_col, value=args.value_col, datetime=args.datetime_col)
    run(
        parquet_path=args.parquet,
        project_id=args.project_id,
        credentials_path=args.credentials,
        cols=cols,
        dry_run=args.dry_run,
    )