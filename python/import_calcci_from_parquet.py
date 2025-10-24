#!/usr/bin/env python3
# -*- coding: utf-8 -*-

"""
Importer un fichier Parquet (prédictions) dans Firestore.

Hypothèses:
- Le parquet a AU MOINS une colonne: "predicted"
- Chaque ligne = un mois
- La DERNIÈRE ligne du parquet correspond au 1er septembre 2025 à 00:00 UTC
- Les lignes précédentes sont les mois précédents (1 août 2025, 1 juillet 2025, ...)
- Toutes les données concernent le pays USA
- La valeur finale à stocker = predicted + 100
- On stocke tout dans la collection "records" avec le schéma:
    {
        country: <ref vers countries/USA>,
        value: <float>,
        dateTime: <datetime UTC 1er du mois>
    }

L'ID du document est "USA_<epochSeconds>" pour être idempotent.

Usage PowerShell:
  python import_predicted_from_parquet.py `
    --parquet "C:\chemin\predictions.parquet" `
    --project-id cci-news-16390 `
    --credentials "C:\chemin\service-account.json" `
    --predicted-col predicted `
    [--dry-run]

Relancer sans --dry-run pour écrire réellement.
"""

from __future__ import annotations

import argparse
from dataclasses import dataclass
from typing import List
from datetime import datetime, timezone
import pandas as pd
from tqdm import tqdm

from firebase_admin import credentials, firestore, initialize_app
from google.cloud.firestore_v1 import Client, WriteBatch, DocumentReference


# ---------- Helpers pays ----------

def ensure_usa_country(db: Client, batch: WriteBatch) -> DocumentReference:
    """
    S'assure que le doc countries/USA existe avec le champ name.
    Retourne la référence.
    """
    doc_ref = db.collection("countries").document("USA")
    batch.set(doc_ref, {"name": "United States"}, merge=True)
    return doc_ref


# ---------- Génération des dates mensuelles ----------

def generate_month_starts_utc(last_date: datetime, n: int) -> List[datetime]:
    """
    last_date: datetime UTC du dernier point (ex: 2025-09-01 00:00:00+00:00)
    n: nombre de lignes dans le parquet

    On retourne une liste de n datetimes UTC triées dans le même ordre que df:
      - La dernière ligne du df => last_date
      - L'avant-dernière        => last_date - 1 mois
      - etc.

    Donc si df est dans l'ordre chronologique ASC ou DESC ?
    >> On part du principe suivant:
       - le fichier est dans l'ordre d'origine que tu souhaites insérer.
       - Tu m'as dit: "la dernière valeur du fichier correspond au 1/9/2025"
         donc df.iloc[-1] == sept 2025
         df.iloc[-2] == août 2025
         etc.

    Donc on construit les dates du passé vers le futur en remontant, puis
    on ré-associe en respectant l'ordre des lignes.
    """
    # normalise pour être sûr qu'on est en UTC sans tz naive
    last_date = last_date.astimezone(timezone.utc)

    # On calcule à l'envers
    dates_rev = []
    year = last_date.year
    month = last_date.month

    for _ in range(n):
        # début du mois en UTC
        dt = datetime(year, month, 1, tzinfo=timezone.utc)
        dates_rev.append(dt)

        # reculer d'un mois
        month -= 1
        if month == 0:
            month = 12
            year -= 1

    # dates_rev[0] = dernière ligne
    # il faut renverser pour aligner: index i du df -> dates[i]
    # df.iloc[-1] doit matcher last_date, donc:
    # dates[i] = dates_rev[::-1][i]
    dates = list(reversed(dates_rev))
    return dates


# ---------- Ecriture Firestore ----------

def write_record_doc(
    db: Client,
    batch: WriteBatch,
    country_ref: DocumentReference,
    value: float,
    ts_dt: datetime,
):
    """
    Ecrit un doc dans 'records' avec id "USA_<epochSeconds>"
    """
    epoch_s = int(ts_dt.timestamp())
    doc_id = f"USA_{epoch_s}"
    doc_ref = db.collection("records").document(doc_id)
    batch.set(
        doc_ref,
        {
            "countryId": country_ref.id,
            "value": float(value) if pd.notna(value) else None,
            "dateTime": ts_dt,  # datetime aware => Firestore Timestamp
        },
        merge=True,
    )


# ---------- Main logic ----------

def run(
    parquet_path: str,
    project_id: str,
    credentials_path: str,
    predicted_col: str,
    dry_run: bool = False,
    batch_size: int = 450,
):
    # Init Firebase Admin
    cred = credentials.Certificate(credentials_path)
    initialize_app(cred, {"projectId": project_id})
    db: Client = firestore.client()

    # Lire parquet
    df = pd.read_parquet(parquet_path)

    # Vérifier colonne prédiction
    if predicted_col not in df.columns:
        raise KeyError(
            f"Colonne manquante dans le parquet: '{predicted_col}'. "
            f"Colonnes trouvées: {list(df.columns)}"
        )

    # On ne garde que la colonne utile
    df = df[[predicted_col]].copy()
    df.rename(columns={predicted_col: "predicted"}, inplace=True)

    # On calcule la "value" finale = predicted + 100
    df["value"] = df["predicted"].astype(float) + 100.0

    # Générer les timestamps mensuels
    # Dernière valeur = 1 septembre 2025 00:00:00 UTC
    last_point_dt = datetime(2025, 9, 1, 0, 0, 0, tzinfo=timezone.utc)

    dates = generate_month_starts_utc(last_point_dt, len(df))

    # Important: on suppose que df.iloc[-1] correspond à last_point_dt
    # => on associe df.index[i] -> dates[i]
    if len(dates) != len(df):
        raise RuntimeError("Nombre de dates générées incohérent.")

    df["dateTime"] = dates

    # Prépare batch
    total_written = 0
    if dry_run:
        # dry run: afficher un petit aperçu
        print("Aperçu (5 dernières lignes):")
        print(df.tail())
        print(f"Lignes totales: {len(df)} (aucune écriture Firestore en dry-run)")
        return

    # Pas dry run => on écrit
    batch = db.batch()
    ops = 0

    # S'assurer que USA existe dans countries
    usa_ref = ensure_usa_country(db, batch)
    ops += 1

    if ops >= batch_size:
        batch.commit()
        batch = db.batch()
        ops = 0
        usa_ref = db.collection("countries").document("USA")

    # Parcours des lignes dans l'ordre du df
    # (donc dates[0] = plus ancien, dates[-1] = 2025-09-01)
    for row in tqdm(df.itertuples(index=False), total=len(df), desc="Import records"):
        value = row.value
        ts_dt = row.dateTime  # datetime UTC déjà calculé

        write_record_doc(db, batch, usa_ref, value, ts_dt)
        ops += 1
        total_written += 1

        if ops >= batch_size:
            batch.commit()
            batch = db.batch()
            ops = 0
            usa_ref = db.collection("countries").document("USA")

    if ops:
        batch.commit()

    print(f"Terminé. {total_written} documents écrits dans 'records'.")


# ---------- CLI ----------

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Importer parquet prédictions mensuelles vers Firestore.records")
    parser.add_argument("--parquet", required=True, help="Chemin du fichier Parquet avec la colonne 'predicted'")
    parser.add_argument("--project-id", required=True, help="ID du projet Firebase/GCP (ex: cci-news-16390)")
    parser.add_argument("--credentials", required=True, help="Chemin vers la clé service account JSON")
    parser.add_argument("--predicted-col", default="predicted", help="Nom de la colonne prédiction dans le parquet")
    parser.add_argument("--dry-run", action="store_true", help="Ne fait qu'une simulation, n'écrit pas dans Firestore")
    args = parser.parse_args()

    run(
        parquet_path=args.parquet,
        project_id=args.project_id,
        credentials_path=args.credentials,
        predicted_col=args.predicted_col,
        dry_run=args.dry_run,
    )
